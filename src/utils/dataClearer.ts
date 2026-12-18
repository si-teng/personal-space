import { imageManager } from './imageManager';
import { storage } from './storage';
import {
  ALL_MODULE_IDS,
  BackupModuleId,
  BACKUP_MODULES,
  collectModuleImageIds,
} from './backupModules';
import { collectReferencedIds } from './references';

/**
 * 清空数据：按模块清除文字记录与对应图片。
 *
 * 数据安全顺序（任何一步失败都不会出现「图片已删、正文还在」的坏数据）：
 * 1. 先快照待清空模块的数据，收集「实际引用」的图片 ID；
 * 2. 逐模块删除文字记录并等待云端确认：
 *    - 删除失败的模块会回滚本地缓存、保留图片，计入 failedModules；
 * 3. 只对文字已成功清空的模块删除图片，并排除「仍被保留数据引用」的图片（跨模块共用时不会误删）；
 * 4. 图片删除失败不影响清空结论，返回剩余数量供调用方提示（孤儿图片后续由自动维护清理）。
 *
 * 与「导出/导入」共用同一份模块口径（backupModules），保证三处行为一致。
 */

export interface ClearResult {
  /** 成功删除的存储键 */
  removedKeys: string[];
  /** 未能删除的存储键（对应模块的文字与图片都保持不变） */
  failedKeys: string[];
  /** 删除失败的模块 */
  failedModules: BackupModuleId[];
  /** 尝试删除的图片 ID（已排除仍被其它数据引用的） */
  imageIds: string[];
  /** 成功删除的图片数 */
  removedImages: number;
  /** 图片删除失败/未删掉的数量（孤儿文件，不影响清空结论） */
  remainingImages: number;
  /** 第一个错误信息（文字删除失败为阻断性错误；图片失败仅作提示） */
  error: string | null;
}

export async function clearModules(moduleIds: BackupModuleId[] | 'all'): Promise<ClearResult> {
  const selected = moduleIds === 'all' ? [...ALL_MODULE_IDS] : [...new Set(moduleIds)];
  if (selected.length === 0) throw new Error('未选择要清空的模块');

  // 1. 删除前快照：用于收集图片引用（删除后缓存里就没有这些数据了）
  const snapshot: Record<string, unknown> = {};
  for (const def of BACKUP_MODULES) {
    if (!selected.includes(def.id)) continue;
    for (const key of def.storageKeys) {
      snapshot[key] = storage.get<unknown>(key);
    }
  }

  // 2. 逐模块清文字：等待云端删除确认，失败则不删该模块图片
  const removedKeys: string[] = [];
  const failedKeys: string[] = [];
  const failedModules: BackupModuleId[] = [];
  const clearableImageIds = new Set<string>();
  let textError: string | null = null;

  for (const def of BACKUP_MODULES) {
    if (!selected.includes(def.id)) continue;
    const result = await storage.removeKeys(def.storageKeys);
    removedKeys.push(...result.removedKeys);
    if (result.failedKeys.length > 0) {
      failedKeys.push(...result.failedKeys);
      failedModules.push(def.id);
      if (!textError) textError = result.error ?? '删除云端数据失败';
      continue;
    }
    for (const imageId of collectModuleImageIds(snapshot, def.id)) {
      if (imageId) clearableImageIds.add(imageId);
    }
  }

  // 3. 只删「已不被任何保留数据引用」的图片：跨模块共用或失败模块仍在引用的图片不删
  const remainingRefs = collectReferencedIds();
  const imageIds = Array.from(clearableImageIds).filter((id) => !remainingRefs.has(id));
  let removedImages = 0;
  let imageError: string | null = null;
  if (imageIds.length > 0) {
    try {
      removedImages = await imageManager.deleteImages(imageIds);
    } catch (error) {
      imageError = error instanceof Error ? error.message : '删除图片失败';
      console.warn('[dataClearer] 删除图片失败', error);
    }
  }
  const remainingImages = Math.max(0, imageIds.length - removedImages);

  return {
    removedKeys,
    failedKeys,
    failedModules,
    imageIds,
    removedImages,
    remainingImages,
    error: textError ?? imageError,
  };
}
