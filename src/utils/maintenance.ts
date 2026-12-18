import { useEffect, useRef } from 'react';
import { cloud } from '../cloud/client';
import { imageManager, getLastListShape } from './imageManager';
import { storage } from './storage';
import { collectReferencedIds, collectReferencedIdsFromRecords } from './references';

/**
 * 后台自动维护：补缩略图 + 清理未使用图片。
 *
 * 为什么放到后台自动跑：
 * 1. 缩略图只在「上传当时」生成，存量照片没有，列表就会一直拉原图；
 *    补图动作本质是「下载原图→压缩→上传」，对用户只是等待，没有决策价值。
 * 2. 旧版保存流程留下的重复副本不被任何记录引用，继续占着配额。
 *
 * 安全边界（任何一条不满足就不删）：
 * - 只处理「不被任何记录引用」的对象（口径见 utils/references）。
 * - 只删除创建时间超过 2 小时的对象：页面加载时不会有人正在编辑，
 *   这条时间窗只是再挡一层「刚上传还没保存就刷新页面」的极端情况。
 * - 引用集合为空时（数据未就绪）整体跳过，绝不在无参照的情况下删东西。
 */

export const THUMBS_UPDATED_EVENT = 'personal-space:thumbs-updated';

const RUN_INTERVAL_MS = 30 * 60 * 1000;
const ORPHAN_MIN_AGE_MS = 2 * 60 * 60 * 1000;
const THUMB_BUDGET = 80;
/**
 * 单次最多清理的孤儿数量。
 * 兜底阈值：即使引用判断出现异常，也不会一次抹掉大批仍被使用的照片；
 * 剩余孤儿交给后续运行分批消化（每批仍带 2 小时创建时间门槛）。
 */
const MAX_ORPHANS_PER_RUN = 20;
/** 模块级并发锁：同一页面内的重复触发（挂载重放、快速刷新）共用同一次执行 */
let inFlight: Promise<MaintenanceResult | null> | null = null;
/** 诊断日志版本，用于在云端确认「线上跑的是哪一版维护逻辑」 */
export const MAINT_VERSION = 7;
/** 节流键带上版本号：维护逻辑一改，下一次打开页面必然重跑，不被旧记录挡住 */
const LAST_RUN_STORAGE_KEY = `personal_space_auto_maintenance_at_v${MAINT_VERSION}`;

/**
 * 把一次维护的结果写进 ops_log 表。
 * 后台任务没有界面可看，出问题时只能靠这条路留下痕迹；
 * 写日志失败一律忽略，绝不能因为诊断而影响主流程。
 */
async function logOps(kind: string, detail: Record<string, unknown>): Promise<void> {
  try {
    const db = cloud.database as unknown as {
      from: (table: string) => { insert: (row: unknown) => Promise<{ error?: { message: string } | null }> };
    };
    const { error } = await db.from('ops_log').insert({ kind, detail: { v: MAINT_VERSION, ...detail } });
    if (error) console.warn('[maintenance] 诊断日志写入失败', error.message);
  } catch (error) {
    console.warn('[maintenance] 诊断日志写入失败', error);
  }
}

export interface MaintenanceResult {
  skipped: boolean;
  thumbsCreated: number;
  thumbsFailed: number;
  orphansRemoved: number;
  orphanBytes: number;
}

/** 通知页面：这批图片的缩略图已就绪，可以换用更小的展示地址 */
export function emitThumbsUpdated(ids: string[]): void {
  if (ids.length === 0) return;
  window.dispatchEvent(new CustomEvent<string[]>(THUMBS_UPDATED_EVENT, { detail: ids }));
}

/**
 * 监听缩略图生成事件，把新地址合并进页面的展示地址表。
 * 列表因此能在缩略图补齐后立刻切换到小图，而无需刷新整页。
 */
export function useThumbRefresh(apply: (updates: Record<string, string>) => void): void {
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    const handler = (event: Event) => {
      const ids = (event as CustomEvent<string[]>).detail;
      if (!Array.isArray(ids) || ids.length === 0) return;
      void (async () => {
        const updates: Record<string, string> = {};
        for (const id of ids) {
          try {
            const url = await imageManager.getDisplayUrl(id);
            if (url) updates[id] = url;
          } catch {
            /* 单张失败不影响其它 */
          }
        }
        if (Object.keys(updates).length > 0) applyRef.current(updates);
      })();
    };
    window.addEventListener(THUMBS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(THUMBS_UPDATED_EVENT, handler);
  }, []);
}

/**
 * 在数据就绪后调用一次。
 * @param options.force 忽略 30 分钟节流（用于手动触发的场景）
 */
export async function runAutoMaintenance(
  options?: { force?: boolean }
): Promise<MaintenanceResult | null> {
  if (inFlight) return inFlight;
  inFlight = runAutoMaintenanceInner(options).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/**
 * 绕过内存缓存，直接读取云端 app_records 的最新快照。
 * 旧标签页的 storage 缓存只在登录时水合一次，可能看不到其它标签页/设备新建的日志等记录；
 * 只拿它判定孤儿，会把正在被引用的图片误删（日志原图丢失事故的根因）。
 * 读取失败时返回 null，调用方必须放弃清理。
 */
async function fetchFreshRecords(): Promise<Record<string, unknown> | null> {
  try {
    const db = cloud.database as unknown as {
      from: (table: string) => {
        select: (columns: string) => Promise<{
          data: Array<{ record_key: string; payload: unknown }> | null;
          error: { message: string } | null;
        }>;
      };
    };
    const { data, error } = await db.from('app_records').select('record_key, payload');
    if (error || !Array.isArray(data)) return null;
    const records: Record<string, unknown> = {};
    data.forEach((row) => {
      if (row && typeof row.record_key === 'string') records[row.record_key] = row.payload;
    });
    return records;
  } catch {
    return null;
  }
}

async function runAutoMaintenanceInner(
  options?: { force?: boolean }
): Promise<MaintenanceResult | null> {
  if (storage.isDemoMode()) {
    void logOps('maintenance.skip', { reason: 'demo' });
    return null;
  }

  const empty: MaintenanceResult = {
    skipped: false,
    thumbsCreated: 0,
    thumbsFailed: 0,
    orphansRemoved: 0,
    orphanBytes: 0,
  };

  let lastRun = 0;
  try {
    lastRun = Number(window.localStorage.getItem(LAST_RUN_STORAGE_KEY) || 0) || 0;
  } catch {
    lastRun = 0;
  }
  if (!options?.force && Date.now() - lastRun < RUN_INTERVAL_MS) {
    void logOps('maintenance.skip', { reason: 'throttled', sinceMs: Date.now() - lastRun });
    return { ...empty, skipped: true };
  }

  // 缓存未完成水合时绝不清理
  if (!storage.isHydrated()) {
    void logOps('maintenance.skip', { reason: 'not-hydrated' });
    return { ...empty, skipped: true };
  }

  // 引用集合 = 当前标签页缓存 ∪ 云端数据库最新记录；后者失败则整体跳过清理
  const localRefs = collectReferencedIds();
  const fresh = await fetchFreshRecords();
  if (!fresh) {
    void logOps('maintenance.skip', { reason: 'no-fresh-refs' });
    return { ...empty, skipped: true };
  }
  const freshRefs = collectReferencedIdsFromRecords(fresh);
  const refs = new Set<string>([...localRefs, ...freshRefs]);
  // 引用集合为空说明本地记录还没就绪，此时任何比对都不可信
  if (refs.size === 0) {
    void logOps('maintenance.skip', { reason: 'no-refs' });
    return { ...empty, skipped: true };
  }

  void logOps('maintenance.start', {
    refs: refs.size,
    localRefs: localRefs.size,
    freshRefs: freshRefs.size,
    force: Boolean(options?.force),
  });

  const result = { ...empty };
  const errors: string[] = [];
  let thumbReason = '';

  // 第一步：给被引用的图片补缩略图（不碰孤儿文件，避免白下载）
  try {
    const thumb = await imageManager.backfillThumbnails(undefined, {
      onlyIds: refs,
      limit: THUMB_BUDGET,
    });
    result.thumbsCreated = thumb.created;
    result.thumbsFailed = thumb.failed;
    thumbReason = thumb.reason || '';
    emitThumbsUpdated(thumb.createdIds);
  } catch (error) {
    errors.push(`thumb: ${error instanceof Error ? error.message : String(error)}`);
    console.warn('[maintenance] 补缩略图失败', error);
  }

  // 第二步：清理无人引用且已「放了一会儿」的图片
  let imageCount = 0;
  let orphanCount = 0;
  try {
    const all = await imageManager.getAllImages();
    imageCount = all.length;
    const cutoff = Date.now() - ORPHAN_MIN_AGE_MS;
    const orphans = all.filter((record) => {
      if (!record.id || refs.has(record.id)) return false;
      const createdAt = Date.parse(record.createdAt);
      return Number.isFinite(createdAt) && createdAt < cutoff;
    });
    orphanCount = orphans.length;
    const batch = orphans.slice(0, MAX_ORPHANS_PER_RUN);
    if (orphans.length > MAX_ORPHANS_PER_RUN) {
      console.warn(
        `[maintenance] 本次只清理前 ${MAX_ORPHANS_PER_RUN} 个孤儿（共 ${orphans.length} 个），其余留待后续运行`
      );
    }
    if (batch.length > 0) {
      result.orphanBytes = batch.reduce((sum, record) => sum + (Number(record.size) || 0), 0);
      result.orphansRemoved = await imageManager.deleteImages(batch.map((record) => record.id));
      console.info(
        `[maintenance] 清理未使用图片 ${result.orphansRemoved} 个（${(result.orphanBytes / 1024 / 1024).toFixed(1)} MB）`
      );
    }
  } catch (error) {
    errors.push(`cleanup: ${error instanceof Error ? error.message : String(error)}`);
    console.warn('[maintenance] 清理未使用图片失败', error);
  }

  void logOps('maintenance.done', {
    ...result,
    imageCount,
    orphanCount,
    shape: getLastListShape(),
    thumbReason,
    errors,
  });

  try {
    window.localStorage.setItem(LAST_RUN_STORAGE_KEY, String(Date.now()));
  } catch {
    /* 隐私模式下写不进去就每次重跑，不影响正确性 */
  }

  return result;
}
