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
 * - 记录归属由数据库 owner_id DEFAULT auth.uid() 决定，前端不传 owner_id。
 */

const TABLE = 'app_records';
const WRITE_DEBOUNCE_MS = 300;

const cache = new Map<string, unknown>();
const dirtyKeys = new Set<string>();
let hydrated = false;
/** 体验模式：只读写内存缓存，不触碰云数据库。 */
let demoMode = false;
/** 本次 hydrate 是否读到了记录。 */
let hadRecords = false;
let hydratePromise: Promise<void> | null = null;
let flushTimer: number | null = null;
let lastError: string | null = null;

function reportError(message: string): void {
  lastError = message;
  console.error('[cloud-storage]', message);
  window.dispatchEvent(new CustomEvent('cloud-storage-error', { detail: message }));
}

type WriteResult = { error: { message: string } | null };
export type FlushResult = { failedKeys: string[]; error: string | null };

async function writeRecord(key: string, value: unknown): Promise<boolean> {
  const updatedAt = new Date().toISOString();

  const upserted = (await db
    .from(TABLE)
    .upsert(
      { record_key: key, payload: value, updated_at: updatedAt },
      { onConflict: 'owner_id,record_key' }
    )) as unknown as WriteResult;
  if (!upserted.error) return true;

  const updated = (await db
    .from(TABLE)
    .update({ payload: value, updated_at: updatedAt })
    .eq('record_key', key)
    .select()) as unknown as WriteResult & { data: unknown[] | null };
  if (!updated.error && Array.isArray(updated.data) && updated.data.length > 0) return true;
  if (updated.error) {
    reportError(updated.error.message);
    return false;
  }

  const inserted = (await db
    .from(TABLE)
    .insert({ record_key: key, payload: value, updated_at: updatedAt })) as unknown as WriteResult;
  if (inserted.error) {
    reportError(inserted.error.message);
    return false;
  }
  return true;
}

async function flush(): Promise<FlushResult> {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  const keys = Array.from(dirtyKeys);
  dirtyKeys.clear();
  if (demoMode) return { failedKeys: [], error: null };
  if (keys.length === 0) return { failedKeys: [], error: null };

  const failedKeys: string[] = [];
  let firstError: string | null = null;

  // 失败的记录重新标脏，后续 set/flush 还能再试；否则一次网络抖动就永久丢写。
  await Promise.all(
    keys.map(async (key) => {
      try {
        const ok = await writeRecord(key, cache.get(key) ?? null);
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
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flush();
  }, WRITE_DEBOUNCE_MS);
}

export const storage = {
  /** 登录后调用：从云端拉取当前用户的全部记录写入内存缓存。 */
  async hydrate(): Promise<void> {
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      const { data, error } = (await db
        .from(TABLE)
        .select('record_key, payload')) as unknown as {
        data: Array<{ record_key: string; payload: unknown }> | null;
        error: { message: string } | null;
      };
      if (error) {
        hydratePromise = null;
        throw new Error(error.message);
      }
      cache.clear();
      for (const row of data ?? []) cache.set(row.record_key, row.payload);
      hadRecords = (data ?? []).length > 0;
      hydrated = true;
    })();
    return hydratePromise;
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
    if (demoMode) return;
    dirtyKeys.add(key);
    scheduleFlush();
  },

  remove(key: string): void {
    cache.delete(key);
    dirtyKeys.delete(key);
    if (demoMode) return;
    void db
      .from(TABLE)
      .delete()
      .eq('record_key', key)
      .then((result: { error: { message: string } | null }) => {
        if (result.error) reportError(result.error.message);
      });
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
    for (const [key, value] of Object.entries(records)) cache.set(key, value);
    demoMode = true;
    hydrated = true;
    hadRecords = true;
    hydratePromise = Promise.resolve();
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
    hydrated = false;
    hydratePromise = null;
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
    if (document.visibilityState === 'hidden') void flush();
  });
  window.addEventListener('beforeunload', () => {
    void flush();
  });
}
