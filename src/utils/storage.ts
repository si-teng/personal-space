import { cloud } from '../cloud/client';

// app_records 未生成列类型定义，放宽查询构造器的类型，避免逐处断言。
const db = cloud.database as any;

/**
 * 数据层：全部记录持久化到云数据库 app_records 表。
 *
 * 设计要点：
 * - 保持原有 get / set / remove 同步接口，页面代码零改动。
 * - 登录后先调用 hydrate() 把该用户的全部记录拉进内存缓存；
 * - get 同步读缓存，set 更新缓存并异步写云端（300ms 合并写入）。
 * - 缓存新鲜度：窗口重新聚焦/标签页恢复可见/网络恢复时 refresh() 拉取最新快照，
 *   只更新未被本地待写改动覆盖的键；同源标签页之间用 BroadcastChannel 互相同步。
 * - 写冲突保护：写入基于 hydrate/refresh 记录的 updated_at 做条件更新；
 *   若云端已被其他标签页/设备更新，用三方合并（基线 / 本地 / 云端）保留双方改动后再写入。
 * - 记录归属由数据库 owner_id DEFAULT auth.uid() 决定，前端不传 owner_id。
 */

const TABLE = 'app_records';
const WRITE_DEBOUNCE_MS = 300;
const REFRESH_THROTTLE_MS = 1500;
const SYNC_CHANNEL = 'personal-space-storage-sync';
const MAX_WRITE_ATTEMPTS = 3;

type Row = {
  record_key: string;
  payload: unknown;
  updated_at?: string | null;
};
type QueryResult = { data: unknown[] | null; error: { message: string } | null };
type WriteResult = { error: { message: string } | null };
export type FlushResult = { failedKeys: string[]; error: string | null };

const cache = new Map<string, unknown>();
const dirtyKeys = new Set<string>();
/** 最近一次从云端读到的记录快照（三方合并的基线）与对应的 updated_at。 */
const baseCache = new Map<string, unknown>();
const baseVersions = new Map<string, string | null>();
/** 每个键的本地编辑序号，用于识别 refresh 期间发生的新写入。 */
const localEditSeq = new Map<string, number>();
let hydrated = false;
/** 体验模式：只读写内存缓存，不触碰云数据库。 */
let demoMode = false;
/** 本次 hydrate 是否读到了记录。 */
let hadRecords = false;
let hydratePromise: Promise<void> | null = null;
let refreshPromise: Promise<void> | null = null;
let lastRefreshAt = 0;
let flushTimer: number | null = null;
/** 正在提交的一轮刷写：后续刷写 / 删除操作要等它结束，避免旧写入覆盖删除结果 */
let flushPromise: Promise<FlushResult> | null = null;
/** 正在删除中的键：refresh 期间跳过，防止已删记录又被云端旧快照写回缓存 */
const removingKeys = new Set<string>();
let lastError: string | null = null;
let channel: BroadcastChannel | null = null;

function reportError(message: string): void {
  lastError = message;
  console.error('[cloud-storage]', message);
  window.dispatchEvent(new CustomEvent('cloud-storage-error', { detail: message }));
}

function bumpEditSeq(key: string): number {
  const next = (localEditSeq.get(key) ?? 0) + 1;
  localEditSeq.set(key, next);
  return next;
}

function cloneValue<T>(value: T): T {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

const ARRAY_ID_FIELDS = ['id', 'key', 'uuid', 'recordId', 'imageId'] as const;

function pickArrayId(item: unknown): string | null {
  if (!isPlainObject(item)) return null;
  for (const field of ARRAY_ID_FIELDS) {
    const value = item[field];
    if (typeof value === 'string' || typeof value === 'number') return String(value);
  }
  return null;
}

/** 数组三方合并：带 id 的对象数组按 id 合并，基本类型数组按集合合并；其余退化为本地优先。 */
function mergeArrays(base: unknown, local: unknown[], remote: unknown[]): unknown[] | null {
  const allItems = [...local, ...remote, ...(Array.isArray(base) ? base : [])];
  if (allItems.length === 0) return local;
  const ided = allItems.every((item) => pickArrayId(item) !== null);
  if (ided) {
    const toMap = (list: unknown[]) => {
      const map = new Map<string, unknown>();
      for (const item of list) map.set(pickArrayId(item)!, item);
      return map;
    };
    const baseList = Array.isArray(base) ? base : [];
    const baseMap = toMap(baseList);
    const localMap = toMap(local);
    const remoteMap = toMap(remote);
    const removed = new Set<string>();
    for (const id of baseMap.keys()) {
      if (!localMap.has(id)) removed.add(id);
    }
    const changed = new Map<string, unknown>();
    for (const [id, value] of localMap) {
      const baseValue = baseMap.get(id);
      if (!baseMap.has(id) || !deepEqual(baseValue, value)) changed.set(id, value);
    }
    const result: unknown[] = [];
    const placed = new Set<string>();
    for (const [id, value] of remoteMap) {
      if (removed.has(id)) continue;
      if (changed.has(id)) {
        result.push(changed.get(id));
        placed.add(id);
      } else {
        result.push(value);
      }
    }
    for (const [id, value] of localMap) {
      if (removed.has(id) || placed.has(id) || !changed.has(id)) continue;
      if (remoteMap.has(id)) {
        // 已在远端顺序中替换过的情况不会到这里；此处补充保险。
        const index = result.findIndex((item) => pickArrayId(item) === id);
        if (index >= 0) {
          result[index] = value;
          placed.add(id);
          continue;
        }
      }
      result.push(value);
      placed.add(id);
    }
    return result;
  }

  const allPrimitive = allItems.every((item) => item === null || typeof item !== 'object');
  if (allPrimitive) {
    const baseArr = Array.isArray(base) ? base : [];
    const removed = baseArr.filter((item) => !local.includes(item));
    const merged = remote.filter((item) => !removed.some((r) => deepEqual(r, item)));
    for (const item of local) {
      if (!merged.some((m) => deepEqual(m, item))) merged.push(item);
    }
    return merged;
  }
  return null;
}

/**
 * 三方合并：以 base 为基线，把本地改动套用到云端最新值上。
 * 返回 null 表示无法安全合并，由调用方退回本地优先。
 */
function mergeThreeWay(base: unknown, local: unknown, remote: unknown, hasBase: boolean): unknown {
  if (deepEqual(local, remote)) return remote;
  if (hasBase && deepEqual(remote, base)) return local;
  if (hasBase && deepEqual(local, base)) return remote;

  if (Array.isArray(local) && Array.isArray(remote)) {
    const merged = mergeArrays(hasBase ? base : undefined, local, remote);
    return merged ?? local;
  }
  if (isPlainObject(local) && isPlainObject(remote)) {
    const baseObj = hasBase && isPlainObject(base) ? base : {};
    const keys = new Set<string>([...Object.keys(baseObj), ...Object.keys(local), ...Object.keys(remote)]);
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      const hasBaseKey = hasBase && isPlainObject(base) && Object.prototype.hasOwnProperty.call(baseObj, key);
      const inLocal = Object.prototype.hasOwnProperty.call(local, key);
      const inRemote = Object.prototype.hasOwnProperty.call(remote, key);
      if (!inLocal) {
        if (!inRemote) continue;
        // 本地删除的键：若远端未改动则保持删除；若远端改过则保留远端最新值。
        if (hasBaseKey && deepEqual(baseObj[key], remote[key])) continue;
        result[key] = remote[key];
        continue;
      }
      if (!inRemote) {
        if (hasBaseKey && deepEqual(baseObj[key], local[key])) continue;
        result[key] = local[key];
        continue;
      }
      result[key] = mergeThreeWay(hasBaseKey ? baseObj[key] : undefined, local[key], remote[key], hasBaseKey);
    }
    return result;
  }
  // 类型不同或基本类型冲突：以本地最新操作为准。
  return local;
}

function broadcastChange(key: string, action: 'update' | 'delete' = 'update'): void {
  if (!channel) return;
  try {
    channel.postMessage({ type: 'record-changed', key, action });
  } catch {
    // 忽略通道关闭等异常
  }
}

async function fetchRecord(key: string): Promise<{ row: Row | null; error: string | null }> {
  const result = (await db
    .from(TABLE)
    .select('record_key, payload, updated_at')
    .eq('record_key', key)) as unknown as {
    data: Row[] | null;
    error: { message: string } | null;
  };
  if (result.error) return { row: null, error: result.error.message };
  return { row: Array.isArray(result.data) && result.data.length > 0 ? result.data[0] : null, error: null };
}

function commitBase(key: string, payload: unknown, version: string | null): void {
  baseCache.set(key, cloneValue(payload));
  baseVersions.set(key, version);
}

function syncCacheAfterWrite(key: string, writtenLocal: unknown, merged: unknown): void {
  // 写入期间如果用户又改了同一个键，保留更新的本地值，等待下一轮 flush。
  if (dirtyKeys.has(key) || !deepEqual(cache.get(key), writtenLocal)) return;
  cache.set(key, cloneValue(merged));
}

async function writeRecord(key: string, value: unknown, attempt = 0): Promise<boolean> {
  const updatedAt = new Date().toISOString();
  const known = baseVersions.has(key);
  const baseVersion = known ? baseVersions.get(key) ?? null : null;

  // 1) 已知远端版本：优先做条件更新，避免覆盖别人的新数据。
  if (known && baseVersion) {
    const updated = (await db
      .from(TABLE)
      .update({ payload: value, updated_at: updatedAt })
      .eq('record_key', key)
      .eq('updated_at', baseVersion)
      .select()) as unknown as QueryResult;
    if (updated.error) {
      reportError(updated.error.message);
      return false;
    }
    if (Array.isArray(updated.data) && updated.data.length > 0) {
      commitBase(key, value, updatedAt);
      syncCacheAfterWrite(key, value, value);
      broadcastChange(key);
      return true;
    }
    // 影响 0 行：记录被远端改动或删除，转入冲突处理。
  }

  // 2) 读取远端最新状态（覆盖首次插入、基线缺失、条件更新冲突）。
  const { row: remoteRow, error: fetchError } = await fetchRecord(key);
  if (fetchError) {
    reportError(fetchError);
    return false;
  }

  if (!remoteRow) {
    // 远端不存在：直接插入。若并发插入导致唯一键冲突，下一轮重读并合并。
    const inserted = (await db
      .from(TABLE)
      .insert({ record_key: key, payload: value, updated_at: updatedAt })) as unknown as WriteResult;
    if (!inserted.error) {
      commitBase(key, value, updatedAt);
      syncCacheAfterWrite(key, value, value);
      broadcastChange(key);
      return true;
    }
    if (attempt + 1 >= MAX_WRITE_ATTEMPTS) {
      reportError(inserted.error.message);
      return false;
    }
    return writeRecord(key, value, attempt + 1);
  }

  const remoteVersion = remoteRow.updated_at ?? null;
  // 基线版本与远端一致（例如首次写入前远端已有同版本）：直接条件覆盖。
  if (known && baseVersion === remoteVersion && remoteVersion) {
    const updated = (await db
      .from(TABLE)
      .update({ payload: value, updated_at: updatedAt })
      .eq('record_key', key)
      .eq('updated_at', remoteVersion)
      .select()) as unknown as QueryResult;
    if (!updated.error && Array.isArray(updated.data) && updated.data.length > 0) {
      commitBase(key, value, updatedAt);
      syncCacheAfterWrite(key, value, value);
      broadcastChange(key);
      return true;
    }
  }

  // 3) 真冲突：三方合并本地与远端改动，再条件写回。
  const hasBase = known && baseCache.has(key);
  const merged = mergeThreeWay(hasBase ? baseCache.get(key) : undefined, value, remoteRow.payload, hasBase);
  if (deepEqual(merged, remoteRow.payload)) {
    // 本地改动已被远端包含或不产生差异：直接采纳远端结果。
    commitBase(key, remoteRow.payload, remoteVersion);
    syncCacheAfterWrite(key, value, remoteRow.payload);
    return true;
  }

  const resolvedAt = new Date().toISOString();
  if (remoteVersion) {
    const updated = (await db
      .from(TABLE)
      .update({ payload: merged, updated_at: resolvedAt })
      .eq('record_key', key)
      .eq('updated_at', remoteVersion)
      .select()) as unknown as QueryResult;
    if (!updated.error && Array.isArray(updated.data) && updated.data.length > 0) {
      commitBase(key, merged, resolvedAt);
      syncCacheAfterWrite(key, value, merged);
      broadcastChange(key);
      return true;
    }
  }
  if (attempt + 1 >= MAX_WRITE_ATTEMPTS) {
    reportError('云端记录冲突且多次重试仍未保存成功，请稍后重试');
    return false;
  }
  return writeRecord(key, value, attempt + 1);
}

async function flush(): Promise<FlushResult> {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (demoMode) return { failedKeys: [], error: null };

  // 串行化：等上一轮刷写结束再取新的一批，避免并发写同一批键互相覆盖
  while (flushPromise) {
    try {
      await flushPromise;
    } catch {
      /* 上一轮的失败已在内部记录并回滚为 dirty */
    }
  }
  // 正在删除的键不再写回（缓存已空，写回只会把 null 或旧值覆盖到云端）
  const keys = Array.from(dirtyKeys).filter((key) => !removingKeys.has(key));
  dirtyKeys.clear();
  if (keys.length === 0) return { failedKeys: [], error: null };

  const run = (async (): Promise<FlushResult> => {
    const failedKeys: string[] = [];
    let firstError: string | null = null;

    // 失败的记录重新标脏，后续 set/flush 还能再试；否则一次网络抖动就永久丢写。
    await Promise.all(
      keys.map(async (key) => {
        const value = cache.get(key) ?? null;
        try {
          const ok = await writeRecord(key, value);
          if (!ok) {
            dirtyKeys.add(key);
            failedKeys.push(key);
          }
        } catch (error) {
          dirtyKeys.add(key);
          failedKeys.push(key);
          const message = error instanceof Error ? error.message : '写入云端失败';
          if (!firstError) firstError = message;
          reportError(message);
        }
      })
    );

    return { failedKeys, error: firstError ?? (failedKeys.length > 0 ? lastError : null) };
  })();

  flushPromise = run;
  try {
    return await run;
  } finally {
    if (flushPromise === run) flushPromise = null;
  }
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flush();
  }, WRITE_DEBOUNCE_MS);
}

export type RemoveResult = { removedKeys: string[]; failedKeys: string[]; error: string | null };

/**
 * 删除若干存储键（连同云端记录），并等待云端确认结果。
 *
 * 与旧的「发后即忘」删除不同：
 * - 本地缓存立即移除，界面同步读到已删除；
 * - 先等待进行中的刷写结束，再按顺序逐键删除，避免旧写入在删除之后落地把记录写回；
 * - 删除失败时恢复本地缓存快照（云端仍在），并如实返回失败键，由调用方提示重试；
 * - 删除期间标注 removingKeys，refresh 不会把云端旧快照重新灌回缓存。
 */
async function deleteKeys(keys: string[]): Promise<RemoveResult> {
  const unique = Array.from(new Set(keys.filter(Boolean)));
  if (unique.length === 0) return { removedKeys: [], failedKeys: [], error: null };

  if (demoMode) {
    for (const key of unique) {
      cache.delete(key);
      dirtyKeys.delete(key);
      baseCache.delete(key);
      baseVersions.delete(key);
      bumpEditSeq(key);
    }
    return { removedKeys: unique, failedKeys: [], error: null };
  }

  // 删除前记录快照：若云端删除失败则恢复本地缓存，保持与云端一致
  const snapshots = new Map<
    string,
    { hasValue: boolean; value: unknown; hasBase: boolean; base: unknown; version: string | null }
  >();
  for (const key of unique) {
    snapshots.set(key, {
      hasValue: cache.has(key),
      value: cache.get(key),
      hasBase: baseCache.has(key),
      base: baseCache.get(key),
      version: baseVersions.get(key) ?? null,
    });
    removingKeys.add(key);
    cache.delete(key);
    dirtyKeys.delete(key);
    baseCache.delete(key);
    baseVersions.delete(key);
    bumpEditSeq(key);
  }

  // 等待所有进行中/待提交的写入结束，避免删除之后又有旧写入把记录写回云端
  try {
    await flush();
  } catch {
    /* flush 内部已记录错误，继续尝试删除 */
  }

  const failedKeys: string[] = [];
  let firstError: string | null = null;
  for (const key of unique) {
    try {
      const result = (await db
        .from(TABLE)
        .delete()
        .eq('record_key', key)) as { error?: { message: string } | null } | undefined;
      if (result?.error) {
        failedKeys.push(key);
        if (!firstError) firstError = result.error.message;
      }
    } catch (error) {
      failedKeys.push(key);
      if (!firstError) firstError = error instanceof Error ? error.message : '删除云端数据失败';
    }
  }

  for (const key of failedKeys) {
    const snap = snapshots.get(key);
    if (snap?.hasValue) cache.set(key, snap.value);
    if (snap?.hasBase) {
      baseCache.set(key, snap.base);
      baseVersions.set(key, snap.version);
    }
    bumpEditSeq(key);
    removingKeys.delete(key);
  }

  const removedSet = new Set(unique.filter((key) => !failedKeys.includes(key)));
  for (const key of removedSet) {
    removingKeys.delete(key);
    broadcastChange(key, 'delete');
  }
  if (failedKeys.length > 0) reportError(firstError ?? '删除云端数据失败');

  return { removedKeys: Array.from(removedSet), failedKeys, error: firstError };
}

export const storage = {
  /** 登录后调用：从云端拉取当前用户的全部记录写入内存缓存。 */
  async hydrate(): Promise<void> {
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      const rows = (await db
        .from(TABLE)
        .select('record_key, payload, updated_at')) as unknown as {
        data: Row[] | null;
        error: { message: string } | null;
      };
      if (rows.error) {
        hydratePromise = null;
        throw new Error(rows.error.message);
      }
      cache.clear();
      baseCache.clear();
      baseVersions.clear();
      for (const row of rows.data ?? []) {
        cache.set(row.record_key, row.payload);
        baseCache.set(row.record_key, cloneValue(row.payload));
        baseVersions.set(row.record_key, row.updated_at ?? null);
      }
      // 主题偏好只是外观设置，不算业务数据；否则新账号选了主题后，
      // 「新账号可用绑定码接入」的提示会被误判为已有数据而不再显示。
      hadRecords = (rows.data ?? []).some((row) => row.record_key !== 'personal_space_theme');
      hydrated = true;
      lastRefreshAt = Date.now();
    })();
    return hydratePromise;
  },

  /**
   * 拉取云端最新快照刷新缓存。
   * - 仅更新未被本地待写改动覆盖、且 refresh 期间没有被再次编辑的键；
   * - 同名键版本（updated_at）未变时保留本地缓存对象引用，避免无意义渲染；
   * - 发现变化时派发 `cloud-storage-refreshed` 事件（detail.changedKeys）。
   */
  async refresh(force = false): Promise<void> {
    if (demoMode || !hydrated) return;
    if (refreshPromise) return refreshPromise;
    const now = Date.now();
    if (!force && now - lastRefreshAt < REFRESH_THROTTLE_MS) return;
    lastRefreshAt = now;

    refreshPromise = (async () => {
      const seqSnapshot = new Map(localEditSeq);
      try {
        const rows = (await db
          .from(TABLE)
          .select('record_key, payload, updated_at')) as unknown as {
          data: Row[] | null;
          error: { message: string } | null;
        };
        if (rows.error || !Array.isArray(rows.data)) return;
        const changedKeys: string[] = [];
        const seen = new Set<string>();

        for (const row of rows.data) {
          const key = row.record_key;
          seen.add(key);
          if (dirtyKeys.has(key) || removingKeys.has(key)) continue;
          if ((localEditSeq.get(key) ?? 0) !== (seqSnapshot.get(key) ?? 0)) continue;

          const remoteVersion = row.updated_at ?? null;
          const hadVersion = baseVersions.has(key);
          const knownVersion = hadVersion ? baseVersions.get(key) : undefined;
          if (!hadVersion || knownVersion !== remoteVersion) {
            const previous = cache.get(key);
            if (!deepEqual(previous, row.payload)) {
              changedKeys.push(key);
              cache.set(key, row.payload);
            }
            commitBase(key, row.payload, remoteVersion);
          }
        }

        // 远端已删除而本地仍保留的键：同步删除（本地有待写改动或正在编辑的键除外）。
        for (const key of Array.from(baseVersions.keys())) {
          if (seen.has(key)) continue;
          if (dirtyKeys.has(key) || removingKeys.has(key)) continue;
          if ((localEditSeq.get(key) ?? 0) !== (seqSnapshot.get(key) ?? 0)) continue;
          if (cache.has(key)) changedKeys.push(key);
          cache.delete(key);
          baseCache.delete(key);
          baseVersions.delete(key);
        }

        if (changedKeys.length > 0) {
          window.dispatchEvent(
            new CustomEvent('cloud-storage-refreshed', { detail: { changedKeys } })
          );
        }
      } catch (error) {
        // 刷新失败不影响本地使用，下次聚焦/联网时会重试。
        console.warn('[cloud-storage] refresh failed', error);
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  },

  /** 当前账号名下是否有任何记录（用于「新账号，可输入绑定码接入」提示）。 */
  hasRecords(): boolean {
    return hadRecords;
  },

  isHydrated(): boolean {
    return hydrated;
  },

  lastError(): string | null {
    return lastError;
  },

  get<T>(key: string): T | null {
    const value = cache.get(key);
    return (value ?? null) as T | null;
  },

  set<T>(key: string, value: T): void {
    cache.set(key, value);
    bumpEditSeq(key);
    if (demoMode) return;
    dirtyKeys.add(key);
    scheduleFlush();
  },

  remove(key: string): void {
    // 立即从缓存移除（调用方同步读到已删除），云端删除在后台等待确认
    void deleteKeys([key]);
  },

  /** 批量删除并等待云端确认；返回失败键，便于清空数据等操作决定是否继续删图片。 */
  async removeKeys(keys: string[]): Promise<RemoveResult> {
    return deleteKeys(keys);
  },

  /**
   * 进入体验模式：用示例数据填充内存缓存，之后所有写入只留在内存。
   * 不产生会话、不写云端，刷新即还原。
   */
  enterDemo(records: Record<string, unknown>): void {
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    cache.clear();
    dirtyKeys.clear();
    baseCache.clear();
    baseVersions.clear();
    localEditSeq.clear();
    removingKeys.clear();
    for (const [key, value] of Object.entries(records)) cache.set(key, value);
    demoMode = true;
    hydrated = true;
    hadRecords = true;
    hydratePromise = Promise.resolve();
    refreshPromise = null;
    lastError = null;
  },

  isDemoMode(): boolean {
    return demoMode;
  },

  /** 立即把待写入的改动提交到云端；返回失败的记录键，便于调用方决定是否提示重试。 */
  async flush(): Promise<FlushResult> {
    return flush();
  },

  /** 登出时清空本地缓存，避免下一个账号读到上一个账号的数据。 */
  reset(): void {
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    cache.clear();
    dirtyKeys.clear();
    baseCache.clear();
    baseVersions.clear();
    localEditSeq.clear();
    removingKeys.clear();
    hydrated = false;
    hydratePromise = null;
    refreshPromise = null;
    lastRefreshAt = 0;
    lastError = null;
    demoMode = false;
    hadRecords = false;
  },

  exportToJSON(data: unknown): string {
    return JSON.stringify(data, null, 2);
  },

  importFromJSON<T>(json: string): T | null {
    try {
      return JSON.parse(json) as T;
    } catch {
      return null;
    }
  },

  /** 导出 CSV：接受任意对象数组，字段取自第一条记录。 */
  exportToCSV<T extends object>(data: T[]): string {
    if (data.length === 0) return '';
    const headers = Object.keys(data[0]);
    const csvContent = [
      headers.join(','),
      ...data.map((row) =>
        headers
          .map((h) => {
            const val = (row as Record<string, unknown>)[h];
            if (val === null || val === undefined) return '';
            const str = String(val);
            if (str.includes(',') || str.includes('"') || str.includes('\n')) {
              return `"${str.replace(/"/g, '""')}"`;
            }
            return str;
          })
          .join(',')
      ),
    ].join('\n');
    return csvContent;
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flush();
    } else {
      void storage.refresh();
    }
  });
  window.addEventListener('focus', () => {
    void storage.refresh();
  });
  window.addEventListener('online', () => {
    void storage.refresh(true);
  });
  window.addEventListener('beforeunload', () => {
    void flush();
  });

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string } | null;
        if (data && data.type === 'record-changed') void storage.refresh(true);
      };
    } catch {
      channel = null;
    }
  }
}
