import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { imageManager } from './imageManager';
import { storage } from './storage';
import {
  ALL_MODULE_IDS,
  BACKUP_FORMAT_VERSION,
  BackupManifest,
  BackupModuleId,
  BACKUP_MODULES,
  collectModuleImageIds,
  getModuleDef,
} from './backupModules';

/**
 * 数据导出器（分包版）。
 *
 * 导出结构：
 *   personal-space-backup-<日期>.zip
 *   ├── manifest.json          # 版本 / 导出时间 / scope / 各模块计数
 *   ├── gallery/data.json + images/
 *   ├── mood/data.json + images/
 *   ├── longterm/data.json + images/
 *   ├── inventory/data.json + images/
 *   └── profile/data.json + images/
 *
 * 每个模块独立成目录：data.json 只含该模块的文字数据，images/ 只含该模块实际引用的图片。
 * 图片以「数据里真正引用的 ID」为准收集，前缀仅作兜底校验。
 */

/** 导出进度（供全屏缓冲遮罩展示，percent 为整体 0-100，保持单调递增）。 */
export interface ExportProgress {
  phase: 'prepare' | 'images' | 'zip' | 'done';
  message: string;
  percent: number;
}

export type ExportProgressHandler = (progress: ExportProgress) => void;

class DataExporter {
  /** 导出指定模块；moduleIds 传 'all' 时导出全部模块。 */
  async exportData(
    moduleIds: BackupModuleId[] | 'all' = 'all',
    onProgress?: ExportProgressHandler
  ): Promise<void> {
    const selected = moduleIds === 'all' ? [...ALL_MODULE_IDS] : [...new Set(moduleIds)];
    if (selected.length === 0) throw new Error('未选择任何导出模块');

    onProgress?.({ phase: 'prepare', message: '正在收集数据…', percent: 0 });

    // 先汇总所有选中模块当前的数据快照（用于引用收集）
    const records: Record<string, unknown> = {};
    for (const def of BACKUP_MODULES) {
      if (!selected.includes(def.id)) continue;
      for (const key of def.storageKeys) {
        records[key] = storage.get<unknown>(key);
      }
    }

    // 预先整理每个模块的数据与图片清单，统计图片总数用于进度条
    const plans = BACKUP_MODULES.filter((def) => selected.includes(def.id)).map((def) => {
      const data: Record<string, unknown> = {};
      for (const key of def.storageKeys) {
        const value = storage.get<unknown>(key);
        if (value !== null && value !== undefined) data[key] = value;
      }
      return { def, data, imageIds: Array.from(collectModuleImageIds(records, def.id)) };
    });
    const totalImages = plans.reduce((sum, plan) => sum + plan.imageIds.length, 0);

    const zip = new JSZip();
    const manifestModules: BackupManifest['modules'] = [];
    let processedImages = 0;

    for (const plan of plans) {
      const folder = zip.folder(plan.def.id);
      if (!folder) continue;

      // 1. 文字数据：仅该模块的存储键
      folder.file('data.json', JSON.stringify(plan.data, null, 2));

      // 2. 图片：该模块实际引用的图片 ID（逐张下载并汇报进度）
      const imagesFolder = folder.folder('images');
      let exportedImages = 0;
      for (const id of plan.imageIds) {
        processedImages += 1;
        onProgress?.({
          phase: 'images',
          message:
            totalImages > 0 ? `正在打包图片 ${processedImages}/${totalImages}` : '正在打包图片…',
          percent: totalImages > 0 ? Math.round((processedImages / totalImages) * 70) : 70,
        });
        const img = await imageManager.getImage(id);
        if (!img) continue; // 原图缺失（如被清理）则跳过，缩略图不在备份范围
        // 保留真实图片类型，避免 PNG / GIF / WebP 被误标成 .jpg 后导入时 MIME 错乱
        const extension =
          img.type === 'image/png'
            ? 'png'
            : img.type === 'image/webp'
              ? 'webp'
              : img.type === 'image/gif'
                ? 'gif'
                : 'jpg';
        imagesFolder?.file(`${id}.${extension}`, img.data);
        exportedImages += 1;
      }

      manifestModules.push({
        id: plan.def.id,
        label: plan.def.label,
        records: this.countRecords(plan.def.id, plan.data),
        images: exportedImages,
      });
    }

    // manifest：包含可导入的模块清单与计数
    const manifest: BackupManifest = {
      format: 'personal-space-backup',
      version: BACKUP_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      scope: selected.length === ALL_MODULE_IDS.length ? 'all' : selected,
      modules: manifestModules,
    };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));

    onProgress?.({ phase: 'zip', message: '正在生成压缩包…', percent: 70 });
    const content = await zip.generateAsync({ type: 'blob' }, (meta) => {
      onProgress?.({
        phase: 'zip',
        message: '正在生成压缩包…',
        percent: 70 + Math.round((meta.percent ?? 0) * 0.3),
      });
    });

    onProgress?.({ phase: 'done', message: '正在下载备份文件…', percent: 100 });
    const date = new Date().toISOString().split('T')[0];
    const suffix = selected.length === ALL_MODULE_IDS.length ? 'all' : selected.join('-');
    saveAs(content, `personal-space-backup-${date}-${suffix}.zip`);
  }

  /** 统计一个模块的文字记录条数，用于 manifest 预览。 */
  private countRecords(moduleId: BackupModuleId, data: Record<string, unknown>): number {
    const def = getModuleDef(moduleId);
    let count = 0;
    for (const key of def.storageKeys) {
      const value = data[key];
      if (Array.isArray(value)) {
        count += value.length;
      } else if (value && typeof value === 'object') {
        // 长期事项是 { matters, records }：取两者数组长度之和
        const obj = value as Record<string, unknown>;
        for (const v of Object.values(obj)) {
          if (Array.isArray(v)) count += v.length;
        }
      } else if (value !== null && value !== undefined) {
        count += 1;
      }
    }
    return count;
  }
}

export const dataExporter = new DataExporter();
