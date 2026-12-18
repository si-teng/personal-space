import { storage } from './storage';
import { GalleryItem, InventoryItem, LongTermData, MoodEntry, STORAGE_KEYS, UserProfile } from '../types';

/**
 * 汇总当前账号所有记录里被引用的图片 ID。
 *
 * 这是「清理未使用图片」与「自动维护」共用的唯一判定口径：
 * 只要某个图片 ID 出现在下列任一位置，它就永远不会被删除。
 *
 * 覆盖范围（新增存放图片的字段时必须同步到这里，否则会被当成孤儿删掉）：
 * - 画廊作品 imageUrls
 * - 物品台账 imageUrls 与说明书图 manualImageId
 * - 日志 imageUrls
 * - 长期事项：事项封面 coverImageId 与记录页 imageIds
 * - 个人资料头像 avatarPath 与主页封面 coverPath
 */
export function collectReferencedIdsFromRecords(records: Record<string, unknown>): Set<string> {
  const refs = new Set<string>();
  const list = <T,>(key: string): T[] => {
    const value = records[key];
    return Array.isArray(value) ? (value as T[]) : [];
  };

  list<GalleryItem>(STORAGE_KEYS.GALLERY).forEach((item) =>
    (item.imageUrls || []).forEach((id) => refs.add(id))
  );

  list<InventoryItem>(STORAGE_KEYS.INVENTORY).forEach((item) => {
    (item.imageUrls || []).forEach((id) => refs.add(id));
    if (item.manualImageId) refs.add(item.manualImageId);
  });

  // 日志图片：漏掉这一段，「清理未使用图片」会把日志照片当孤儿删除
  list<MoodEntry>(STORAGE_KEYS.MOOD_ENTRIES).forEach((entry) =>
    (entry.imageUrls || []).forEach((id) => refs.add(id))
  );

  // 长期事项：事项封面 + 记录页图片
  const longTerm = records[STORAGE_KEYS.LONGTERM] as LongTermData | null | undefined;
  (longTerm?.matters || []).forEach((matter) => {
    if (matter.coverImageId) refs.add(matter.coverImageId);
  });
  (longTerm?.records || []).forEach((record) => {
    (record.imageIds || []).forEach((id) => refs.add(id));
  });

  const profile = records[STORAGE_KEYS.PROFILE] as UserProfile | null | undefined;
  if (profile?.avatarPath) refs.add(profile.avatarPath);
  if (profile?.coverPath) refs.add(profile.coverPath);

  return refs;
}

/**
 * 以内存缓存为准汇总引用。
 * 注意：缓存只在登录时 hydrate 一次，长时间未刷新的旧标签页可能缺少其它标签页新建的记录；
 * 删除云端文件前必须再用云端最新记录求一次并集（见 maintenance.ts）。
 */
export function collectReferencedIds(): Set<string> {
  return collectReferencedIdsFromRecords({
    [STORAGE_KEYS.GALLERY]: storage.get(STORAGE_KEYS.GALLERY),
    [STORAGE_KEYS.INVENTORY]: storage.get(STORAGE_KEYS.INVENTORY),
    [STORAGE_KEYS.MOOD_ENTRIES]: storage.get(STORAGE_KEYS.MOOD_ENTRIES),
    [STORAGE_KEYS.LONGTERM]: storage.get(STORAGE_KEYS.LONGTERM),
    [STORAGE_KEYS.PROFILE]: storage.get(STORAGE_KEYS.PROFILE),
  });
}
