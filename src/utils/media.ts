import { imageManager } from './imageManager';

/**
 * 照片集合与封面的统一规则。
 *
 * 历史实现里「封面」只是数组第 0 张的隐含语义，没有任何显式字段，
 * 于是出现三个连带问题：删除第 0 张时无法判断封面该落到谁身上、
 * 跨端展示时封面可能取到空值、列表卡片与详情页可能显示不同的图。
 * 这里把规则收敛成两个纯函数，页面层只做调用，不再各自推断。
 */

/** 取当前有效封面；无照片或有异常值时返回 null。 */
export function resolveCoverId(imageIds: string[] | undefined, coverImageId?: string): string | null {
  const ids = imageIds ?? [];
  if (ids.length === 0) return null;
  if (coverImageId && ids.includes(coverImageId)) return coverImageId;
  return ids[0];
}

/**
 * 计算删除若干张照片后的封面。
 * 规则：优先保持原封面；原封面被删则回落到剩余的第一张；全部删完则为 null。
 */
export function coverAfterRemoval(
  imageIds: string[],
  coverImageId: string | undefined,
  removedIds: string[]
): string | null {
  const remaining = imageIds.filter((id) => !removedIds.includes(id));
  if (remaining.length === 0) return null;
  if (coverImageId && remaining.includes(coverImageId)) return coverImageId;
  return remaining[0];
}

/** 生成带业务前缀的唯一文件 ID。用时间戳 + 随机串，避免按数组下标命名造成覆盖。 */
export function newMediaId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now()}_${random}`;
}

/**
 * 删除云端图片，失败只记录不抛出。
 * 图片文件属于「尽力删除」的资源：删不掉最多留下一个孤儿文件，
 * 但绝不能让一次网络失败阻断用户的界面操作。
 */
export async function deleteMediaQuietly(id: string | undefined | null): Promise<boolean> {
  if (!id) return false;
  try {
    await imageManager.deleteImage(id);
    return true;
  } catch (error) {
    console.warn('[media] 删除图片失败，已跳过', id, error);
    return false;
  }
}

/** 批量删除，返回成功数量。 */
export async function deleteMediaBatchQuietly(ids: string[]): Promise<number> {
  let ok = 0;
  for (const id of ids) {
    if (await deleteMediaQuietly(id)) ok += 1;
  }
  return ok;
}

/** 清理数组中的重复 ID，保持首次出现的顺序。 */
export function dedupeIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
