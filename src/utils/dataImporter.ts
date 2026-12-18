import JSZip from 'jszip';
import { LongTermData, STORAGE_KEYS } from '../types';
import { imageManager } from './imageManager';
import { storage } from './storage';
import {
  ALL_MODULE_IDS,
  BackupManifest,
  BackupModuleId,
  BACKUP_MODULES,
  getModuleDef,
} from './backupModules';

/** 单个模块导入时的冲突策略。 */
export type ModuleConflictStrategy = 'overwrite' | 'merge';

export interface ModuleImportPlan {
  moduleId: BackupModuleId;
  strategy: ModuleConflictStrategy;
}

export interface ImportResult {
  success: boolean;
  message: string;
  /** 导入过程中缺失、无法写入的图片（含路径）。 */
  missingImages: string[];
  importedImages: number;
}

/** 导入进度（供全屏缓冲遮罩展示，percent 为整体 0-100）。 */
export interface ImportProgress {
  phase: 'read' | 'upload' | 'save';
  message: string;
  percent: number;
}

export type ImportProgressHandler = (progress: ImportProgress) => void;

interface ModulePayload {
  data: Record<string, unknown>;
  /** 图片：文件名 → File */
  images: Map<string, File>;
}

class DataImporter {
  /**
   * 读取备份文件，返回其中包含的模块清单，供导入界面勾选。
   * 返回 null 表示无法解析（不是合法的备份包）。
   */
  async inspectBackup(file: File): Promise<{ manifest: BackupManifest | null; modules: BackupModuleId[] }> {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      return { manifest: null, modules: [] };
    }
    try {
      const zip = await JSZip.loadAsync(file);
      const manifestFile = zip.file('manifest.json');
      if (manifestFile) {
        const manifest = JSON.parse(await manifestFile.async('string')) as BackupManifest;
        // 去重并校验模块 id，避免畸形 manifest 重复导入同一模块
        const ids = Array.from(
          new Set(manifest.modules.map((m) => m.id).filter((id) => ALL_MODULE_IDS.includes(id)))
        );
        return { manifest, modules: ids };
      }
      // 兼容旧版：只有 data.json，无 manifest —— 视为包含全部模块（按旧字段判断）
      const dataFile = zip.file('data.json');
      if (dataFile) {
        const data = JSON.parse(await dataFile.async('string')) as Record<string, unknown>;
        const legacyIds = this.detectLegacyModules(data);
        return { manifest: null, modules: legacyIds };
      }
      return { manifest: null, modules: [] };
    } catch {
      return { manifest: null, modules: [] };
    }
  }

  /**
   * 按计划导入选中模块。
   * plan 中每个模块指定覆盖 / 合并策略；onProgress 用于汇报读取 / 上传图片 / 同步进度。
   */
  async importFromZip(
    file: File,
    plan: ModuleImportPlan[],
    onProgress?: ImportProgressHandler
  ): Promise<ImportResult> {
    try {
      onProgress?.({ phase: 'read', message: '正在解析备份包…', percent: 0 });
      const zip = await JSZip.loadAsync(file);
      const entryNames = Object.keys(zip.files);

      /** 某模块在包内是否有独立目录（新版分包结构）；注意不能用 zip.folder() 判断，它会创建目录。 */
      const hasModuleFolder = (moduleId: BackupModuleId): boolean =>
        zip.file(`${moduleId}/data.json`) !== null ||
        entryNames.some((name) => name === moduleId || name.startsWith(`${moduleId}/`));

      // 估算图片总数：只统计本次实际要导入的模块，避免进度条长期停在中间
      const totalImages = entryNames.filter((name) => {
        if (zip.files[name].dir) return false;
        return plan.some((entry) => {
          if (hasModuleFolder(entry.moduleId)) return name.startsWith(`${entry.moduleId}/images/`);
          // 旧版备份：图片在顶层 images/ 下
          return name.startsWith('images/');
        });
      }).length;
      let processedImages = 0;
      const reportImage = () => {
        processedImages += 1;
        const shown = Math.min(processedImages, totalImages);
        onProgress?.({
          phase: 'upload',
          message:
            totalImages > 0 ? `正在导入图片 ${shown}/${totalImages}` : '正在导入图片…',
          percent: totalImages > 0 ? Math.round((shown / totalImages) * 70) : 0,
        });
      };

      onProgress?.({ phase: 'read', message: '正在读取备份数据…', percent: 5 });

      const missingImages: string[] = [];
      let importedImages = 0;

      for (const entry of plan) {
        const def = getModuleDef(entry.moduleId);
        const folderName = entry.moduleId;
        const moduleFolderExists = hasModuleFolder(entry.moduleId);

        if (moduleFolderExists) {
          // 新版分包结构
          const payload = await this.readModulePayload(zip, folderName, def.storageKeys);
          importedImages += await this.importModuleImages(payload.images, missingImages, reportImage);
          this.writeModuleData(entry, def.storageKeys, payload.data);
        } else {
          // 兼容旧版：从顶层 data.json 取该模块字段，图片从顶层 images/ 取
          const topData = zip.file('data.json');
          if (topData) {
            const all = JSON.parse(await topData.async('string')) as Record<string, unknown>;
            const data: Record<string, unknown> = {};
            for (const key of def.storageKeys) {
              if (key in all) data[key] = all[key];
            }
            const images = await this.readLegacyImages(zip, def);
            importedImages += await this.importModuleImages(images, missingImages, reportImage);
            this.writeModuleData(entry, def.storageKeys, data);
          }
        }
      }

      // 关键：storage.set 只写内存缓存，云端提交是防抖异步的。
      // 不等它落地就刷新页面，未发送的请求会被卸载中断，表现为「导入成功但数据没了」。
      onProgress?.({ phase: 'save', message: '正在同步到云端…', percent: 75 });
      const persisted = await storage.flush();
      if (persisted.failedKeys.length > 0) {
        return {
          success: false,
          message: `数据已读入，但同步到云端失败（${persisted.error ?? '未知错误'}）。请检查网络后重新导入，否则刷新后会丢失。`,
          missingImages,
          importedImages,
        };
      }

      onProgress?.({ phase: 'save', message: '同步完成', percent: 100 });
      return {
        success: true,
        message: '数据导入成功',
        missingImages,
        importedImages,
      };
    } catch (error) {
      return {
        success: false,
        message: `导入失败: ${error instanceof Error ? error.message : '未知错误'}`,
        missingImages: [],
        importedImages: 0,
      };
    }
  }

  /** 读取分包结构下某模块的 data.json 与 images/。 */
  private async readModulePayload(
    zip: JSZip,
    folderName: string,
    storageKeys: string[]
  ): Promise<ModulePayload> {
    const data: Record<string, unknown> = {};
    const dataFile = zip.file(`${folderName}/data.json`);
    if (dataFile) {
      const parsed = JSON.parse(await dataFile.async('string')) as Record<string, unknown>;
      for (const key of storageKeys) {
        if (key in parsed) data[key] = parsed[key];
      }
    }

    const images = new Map<string, File>();
    const imageFiles = Object.keys(zip.files).filter(
      (name) => name.startsWith(`${folderName}/images/`) && !zip.files[name].dir
    );
    for (const filePath of imageFiles) {
      const file = zip.file(filePath);
      if (!file) continue;
      const blob = await file.async('blob');
      const fileName = filePath.split('/').pop() ?? '';
      const id = fileName.replace(/\.(jpg|jpeg|png|webp|gif)$/i, '');
      const extension = fileName.match(/\.([^.]+)$/)?.[1] || 'jpg';
      const mimeType = blob.type || `image/${extension === 'jpg' ? 'jpeg' : extension}`;
      images.set(id, new File([blob], fileName, { type: mimeType }));
    }
    return { data, images };
  }

  /** 兼容旧版顶层 images/ 目录：按模块前缀过滤出该模块的图片。 */
  private async readLegacyImages(zip: JSZip, def: ReturnType<typeof getModuleDef>): Promise<Map<string, File>> {
    const images = new Map<string, File>();
    const imageFiles = Object.keys(zip.files).filter(
      (name) => name.startsWith('images/') && !zip.files[name].dir
    );
    for (const filePath of imageFiles) {
      const file = zip.file(filePath);
      if (!file) continue;
      const fileName = filePath.replace('images/', '');
      const id = fileName.replace(/\.(jpg|jpeg|png|webp|gif)$/i, '');
      // 仅该模块前缀的图片
      if (!def.imagePrefixes.some((prefix) => id.startsWith(prefix))) continue;
      const blob = await file.async('blob');
      const extension = fileName.match(/\.([^.]+)$/)?.[1] || 'jpg';
      const mimeType = blob.type || `image/${extension === 'jpg' ? 'jpeg' : extension}`;
      images.set(id, new File([blob], fileName, { type: mimeType }));
    }
    return images;
  }

  /** 上传一个模块的图片，返回成功数量；每处理完一张调用一次 onEach 汇报进度。 */
  private async importModuleImages(
    images: Map<string, File>,
    missingImages: string[],
    onEach?: () => void
  ): Promise<number> {
    let imported = 0;
    for (const [id, file] of images) {
      try {
        const prefix = id.split('_')[0] || 'img';
        await imageManager.saveImage(file, prefix, id);
        imported += 1;
      } catch {
        missingImages.push(id);
      }
      onEach?.();
    }
    return imported;
  }

  /** 按冲突策略写入一个模块的数据。 */
  private writeModuleData(entry: ModuleImportPlan, storageKeys: string[], data: Record<string, unknown>): void {
    for (const key of storageKeys) {
      const incoming = data[key];
      if (incoming === null || incoming === undefined) continue;
      if (entry.strategy === 'overwrite') {
        storage.set(key, incoming);
        continue;
      }
      // 合并策略
      const existing = storage.get<unknown>(key);
      if (existing === null || existing === undefined) {
        storage.set(key, incoming);
        continue;
      }
      storage.set(key, this.mergeValue(key, existing, incoming));
    }
  }

  /** 合并单个键的新旧值（数组按 id 合并，长期事项按 matters/records 合并，其余取新值）。 */
  private mergeValue(key: string, existing: unknown, incoming: unknown): unknown {
    if (Array.isArray(existing) && Array.isArray(incoming)) {
      return this.mergeArrayById(existing as Array<{ id?: string }>, incoming as Array<{ id?: string }>);
    }
    if (key === STORAGE_KEYS.LONGTERM && this.isLongTermData(incoming)) {
      const inc = incoming as LongTermData;
      const ex = this.isLongTermData(existing) ? (existing as LongTermData) : { matters: [], records: [] };
      return {
        matters: this.mergeArrayById(ex.matters ?? [], inc.matters ?? []),
        records: this.mergeArrayById(ex.records ?? [], inc.records ?? []),
      };
    }
    // 普通对象 / 基本类型：导入值覆盖（个人数据类，取较新）
    return incoming;
  }

  private mergeArrayById<T extends { id?: string }>(existing: T[], incoming: T[]): T[] {
    const incomingIds = new Set(incoming.filter((i) => i && i.id).map((i) => i!.id));
    const kept = existing.filter((i) => !(i && i.id) || !incomingIds.has(i.id));
    return [...incoming, ...kept];
  }

  private isLongTermData(value: unknown): value is LongTermData {
    return (
      !!value &&
      typeof value === 'object' &&
      ('matters' in (value as object) || 'records' in (value as object))
    );
  }

  /** 旧版 data.json 里有哪些模块（按字段存在性判断）。 */
  private detectLegacyModules(data: Record<string, unknown>): BackupModuleId[] {
    const modules: BackupModuleId[] = [];
    if (STORAGE_KEYS.GALLERY in data) modules.push('gallery');
    if (STORAGE_KEYS.MOOD_ENTRIES in data) modules.push('mood');
    if (STORAGE_KEYS.LONGTERM in data) modules.push('longterm');
    if (STORAGE_KEYS.INVENTORY in data) modules.push('inventory');
    if (STORAGE_KEYS.PROFILE in data) modules.push('profile');
    return modules;
  }

  async validateImportFile(file: File): Promise<{ valid: boolean; message: string }> {
    if (file.name.toLowerCase().endsWith('.zip')) {
      const { manifest, modules } = await this.inspectBackup(file);
      if (modules.length > 0) {
        return { valid: true, message: `有效的备份文件（含 ${modules.length} 个模块）` };
      }
      // 可能是旧版纯 data-only 的 zip，或有 manifest 但模块为空
      try {
        const zip = await JSZip.loadAsync(file);
        const hasDataJson = zip.file('data.json') !== null;
        return {
          valid: hasDataJson,
          message: hasDataJson ? '有效的备份文件' : 'ZIP 文件中缺少 data.json 或 manifest.json',
        };
      } catch {
        return { valid: false, message: '无效的 ZIP 文件' };
      }
    }
    if (file.name.toLowerCase().endsWith('.json')) {
      try {
        const content = await file.text();
        JSON.parse(content);
        return { valid: true, message: '有效的 JSON 文件' };
      } catch {
        return { valid: false, message: '无效的 JSON 文件' };
      }
    }
    return { valid: false, message: '不支持的文件格式' };
  }
}

export const dataImporter = new DataImporter();
