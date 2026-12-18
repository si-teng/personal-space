import { cloud } from '../cloud/client';
import { fetchOwnerUid } from '../cloud/accountLinking';
import { storage } from './storage';
import { convertHeicToJpeg, isHeicFile } from './heic';

/**
 * 图片管理：文件存于云存储 users/<uid>/images/ 下，读取使用短时签名 URL。
 * 对外接口与原 IndexedDB 版本保持一致，页面代码无需改动。
 */

/** 体验模式下的占位图：确定性渐变，不请求任何网络资源。 */
function demoPlaceholder(id: string): string {
  const palette = [
    ['#fde68a', '#f59e0b'],
    ['#bfdbfe', '#6366f1'],
    ['#bbf7d0', '#10b981'],
    ['#fecdd3', '#f43f5e'],
  ];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) % 997;
  const [from, to] = palette[hash % palette.length];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
    `</linearGradient></defs><rect width="640" height="480" fill="url(#g)"/>` +
    `<text x="320" y="250" font-family="system-ui,sans-serif" font-size="22" ` +
    `fill="#ffffff" fill-opacity="0.9" text-anchor="middle">体验示例图片</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

interface ImageRecord {
  id: string;
  data: Blob;
  type: string;
  size: number;
  createdAt: string;
}

const SIGNED_URL_TTL_SECONDS = 3600;
const URL_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const IMAGE_PREFIX = 'images';
/** 缩略图独立目录：列表卡片只加载这里的小图，流量约为原图的 5%–8%。 */
const THUMB_PREFIX = 'thumbs';

/**
 * 把 storage.list 的返回值收敛成数组。
 *
 * 实测线上 `list()` 返回的 data 不是数组（按数组用会抛 `r.map is not a function`），
 * 而是包了一层的对象。这里按「数组 → 任意字段里的数组」两段兜底，
 * 并把实际形状记下来，便于在云端日志里核对是哪一种形态。
 */
let lastListShape = '';
function describeListShape(raw: unknown): string {
  if (Array.isArray(raw)) return `array(${raw.length})`;
  if (raw && typeof raw === 'object') {
    const entries = Object.entries(raw as Record<string, unknown>).map(([key, value]) =>
      Array.isArray(value) ? `${key}[${value.length}]` : key
    );
    return `object(${entries.join(',')})`;
  }
  return typeof raw;
}
/**
 * 实测返回形态：`{ folders, objects, hasNext }` —— 文件在 `objects` 里。
 * 早期版本用「取任意字段里的数组」，会先命中空的 `folders` 而返回 []，
 * 表现为 imageCount 恒为 0、但没有任何报错。因此必须按字段名优先取。
 */
const FILE_LIST_KEYS = ['objects', 'files', 'data', 'items', 'results', 'entries'];
function extractFileList(raw: unknown): any[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object') return [];

  const record = raw as Record<string, unknown>;
  for (const key of FILE_LIST_KEYS) {
    const value = record[key];
    if (Array.isArray(value)) return value;
  }
  // 兜底：没有约定字段时，取最长的那个数组（空数组一定是 folders 之类的辅助字段）
  let best: any[] = [];
  for (const value of Object.values(record)) {
    if (Array.isArray(value) && value.length > best.length) best = value;
  }
  return best;
}
export function getLastListShape(): string {
  return lastListShape;
}

/**
 * 分页拉全某个目录下的文件。
 *
 * 网关单页有上限（实测一次最多 100 条），目录里超过这个数时只取第一页会
 * 漏掉后面的对象——表现为「有图片但 imageCount 偏小」。这里按 offset 翻页，
 * 直到 `hasNext` 为假；同时用「本页为空」与「返回不足一页」双重终止条件兜底，
 * 避免服务端不返回 hasNext 时死循环。
 */
const LIST_PAGE_SIZE = 100;
const LIST_MAX_PAGES = 50;
async function listAllFiles(path: string): Promise<{ files: any[]; shape: string }> {
  const files: any[] = [];
  // 按对象名去重：网关的分页是游标制的，offset 传了也不会生效，
  // 下一页会原样返回同一批对象；不去重会把 100 个对象累加成 5000 个。
  const seen = new Set<string>();
  let shape = '';
  for (let page = 0; page < LIST_MAX_PAGES; page++) {
    const { data, error } = await cloud.storage.list(path, {
      limit: LIST_PAGE_SIZE,
      offset: page * LIST_PAGE_SIZE,
    });
    if (error || !data) break;
    if (!shape) shape = describeListShape(data);

    const batch = extractFileList(data);
    if (batch.length === 0) break;

    let added = 0;
    for (const file of batch) {
      const key = String((file as { name?: string } | null)?.name ?? '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      files.push(file);
      added += 1;
    }

    const hasNext = (data as unknown as Record<string, unknown>).hasNext;
    // 这一页全是旧对象 → 翻页没生效，立刻停，否则会把同一批重复累加
    if (added === 0) break;
    if (hasNext === false) break;
    if (hasNext === undefined && batch.length < LIST_PAGE_SIZE) break;
  }
  return { files, shape };
}

/**
 * 尺寸与质量参数。
 *
 * 原图默认**不再重编码**：文件原样上传，像素、色深、元数据全部保留，
 * 查看大图即原始画质。只有超出下面的安全阈值时才做保护性压缩——
 * 目的是挡住手机全景图、RAW 转出的巨幅图片，而不是削弱正常照片。
 *
 * 代价：手机照片单张 3–6MB，上传更慢、存储与流量成本约为压缩方案的 5–10 倍。
 * 这是用户明确选择「清晰度优先」后的结果。
 */
const RAW_MAX_EDGE = 4096;
const RAW_MAX_BYTES = 8 * 1024 * 1024;
const SAFETY_QUALITY = 0.92;

/**
 * HEIC 转 JPEG 的质量。
 * HEIC 本身是有损压缩，转 JPEG 必有一次重编码，因此给到 0.92（视觉上难以分辨），
 * 而不是缩略图用的 0.72。分辨率上限与 RAW_MAX_EDGE 对齐：只做一次编码，
 * 不再进通用压缩流程，避免二次有损。
 */
const HEIC_JPEG_QUALITY = 0.92;

/** 显式传入尺寸上限时使用的兜底值（历史调用方仍可要求缩小） */
const FULL_MAX_EDGE = 2560;
const FULL_QUALITY = 0.88;
const THUMB_MAX_EDGE = 480;
const THUMB_QUALITY = 0.72;

class ImageManager {
  private urlCache: Map<string, { url: string; expiresAt: number }> = new Map();
  private uid: string | null = null;
  /** 云端已存在缩略图的对象 ID 集合，首次需要时通过一次 list 建立 */
  private thumbSet: Set<string> | null = null;
  private thumbSetPromise: Promise<Set<string>> | null = null;

  private async requireUid(): Promise<string> {
    if (this.uid) return this.uid;
    // 已绑定账号的图片归属主账号：路径必须按 resolve 后的 owner 拼，否则换个
    // 登录方式进来就看不到原来的照片。
    const owner = await fetchOwnerUid();
    if (owner) {
      this.uid = owner;
      return owner;
    }
    const { data: session } = await cloud.auth.getSession();
    const id = (session?.user as { id?: string } | undefined)?.id;
    if (!id) throw new Error('请先登录后再操作图片');
    this.uid = id;
    return this.uid;
  }

  private objectPath(uid: string, imageId: string): string {
    return cloud.storage.userPath(uid, `${IMAGE_PREFIX}/${imageId}`);
  }

  private thumbPath(uid: string, imageId: string): string {
    return cloud.storage.userPath(uid, `${THUMB_PREFIX}/${imageId}`);
  }

  /** 登出时调用，清空用户身份与签名 URL 缓存。 */
  reset(): void {
    this.uid = null;
    this.urlCache.clear();
    this.thumbSet = null;
    this.thumbSetPromise = null;
  }

  async init(): Promise<void> {
    await this.requireUid();
  }

  /** 读取图片实际像素尺寸；无法解码（如浏览器不支持的格式）时返回 null。 */
  private readImageSize(file: File): Promise<{ width: number; height: number } | null> {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  /**
   * 原图落地策略：默认零重编码、原样上传。
   * 仅当长边超过 4096px 或体积超过 8MB 时，才压到 4096px / q0.92 作为安全兜底。
   */
  private async prepareOriginal(file: File): Promise<File> {
    if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
    const size = await this.readImageSize(file);
    if (!size) return file;
    const longEdge = Math.max(size.width, size.height);
    if (longEdge <= RAW_MAX_EDGE && file.size <= RAW_MAX_BYTES) return file;

    console.info(
      '[imageManager] 原图超出安全阈值，转为 4096px 压缩：',
      file.name,
      `${size.width}×${size.height}`,
      `${(file.size / 1024 / 1024).toFixed(1)}MB`
    );
    return this.compressImage(file, RAW_MAX_EDGE, RAW_MAX_EDGE, SAFETY_QUALITY);
  }

  /**
   * HEIC/HEIF 统一转 JPEG 后再入库。
   *
   * 浏览器除 Safari 外都无法解码 HEIC，原样上传的结果是一张谁也打不开的图。
   * 转换后仍按「原图」策略处理：单次编码、长边 4096px、质量 0.92。
   */
  private async normalizeForUpload(file: File): Promise<File> {
    if (!isHeicFile(file)) return file;
    const jpeg = await convertHeicToJpeg(file, {
      quality: HEIC_JPEG_QUALITY,
      maxEdge: RAW_MAX_EDGE,
    });
    console.info('[imageManager] HEIC 已转为 JPEG：', file.name, '→', jpeg.name, jpeg.type);
    return jpeg;
  }

  async saveImage(
    file: File,
    prefix: string = 'img',
    customId?: string,
    options?: { maxWidth?: number; maxHeight?: number }
  ): Promise<string> {
    if (storage.isDemoMode()) throw new Error('体验模式下无法上传图片，登录后即可保存到云端');
    const uid = await this.requireUid();
    const id = customId || `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

    // HEIC 先转 JPEG，后续所有分支（含头像这类需要重编码的调用）都只面对普通位图
    const source = await this.normalizeForUpload(file);

    // 调用方显式要求尺寸（头像等）才重编码；否则保持原始画质
    const payload =
      options?.maxWidth || options?.maxHeight
        ? await this.compressImage(
            source,
            options.maxWidth ?? FULL_MAX_EDGE,
            options.maxHeight ?? FULL_MAX_EDGE,
            FULL_QUALITY
          )
        : await this.prepareOriginal(source);

    const { error } = await cloud.storage.upload(this.objectPath(uid, id), payload, {
      contentType: payload.type || 'image/jpeg',
      cacheControl: '86400',
      upsert: true,
      metadata: { purpose: prefix },
    });
    if (error) throw new Error(error.message);
    this.urlCache.delete(id);

    // 缩略图失败不阻断上传：列表会回退到原图，只是慢一点
    await this.uploadThumbnail(uid, id, payload);
    return id;
  }

  /**
   * 生成并上传缩略图。源图取「已压缩的原图」而非用户原始文件，
   * 省掉一次大图解码，且缩略图与原图在色彩上完全一致。
   */
  private async uploadThumbnail(uid: string, id: string, source: File | Blob): Promise<boolean> {
    try {
      const filename = `${id}.jpg`;
      const sourceFile = source instanceof File && source.name === filename
        ? source
        : new File([source], filename, { type: source.type || 'image/jpeg' });
      const thumb = await this.compressImage(sourceFile, THUMB_MAX_EDGE, THUMB_MAX_EDGE, THUMB_QUALITY);
      const { error } = await cloud.storage.upload(this.thumbPath(uid, id), thumb, {
        // GIF 等不参与压缩的格式会原样落盘，类型跟随实际内容
        contentType: thumb.type || 'image/jpeg',
        // 缩略图内容不可变（文件名即唯一 ID），允许长缓存
        cacheControl: '604800',
        upsert: true,
        metadata: { purpose: 'thumb' },
      });
      if (error) return false;
      this.thumbSet?.add(id);
      this.urlCache.delete(`thumb:${id}`);
      return true;
    } catch (error) {
      console.warn('[imageManager] 缩略图生成失败，已回退原图', id, error);
      return false;
    }
  }

  /**
   * 建立「哪些对象已有缩略图」的索引。
   * 只发一次 list 请求（1000 条上限已覆盖个人相册规模），结果常驻内存。
   */
  private async loadThumbSet(): Promise<Set<string>> {
    if (this.thumbSet) return this.thumbSet;
    if (this.thumbSetPromise) return this.thumbSetPromise;

    this.thumbSetPromise = (async () => {
      try {
        const uid = await this.requireUid();
        const { files } = await listAllFiles(`users/${uid}/${THUMB_PREFIX}`);
        const set = new Set<string>();
        files.forEach((file) => {
          const name = ((file?.name as string) ?? '').split('/').pop();
          if (name) set.add(name);
        });
        return set;
      } catch {
        return new Set<string>();
      }
    })();

    this.thumbSet = await this.thumbSetPromise;
    this.thumbSetPromise = null;
    return this.thumbSet;
  }

  /** 缩略图签名 URL；该对象没有缩略图时返回 null，调用方回退原图。 */
  async getThumbUrl(id: string): Promise<string | null> {
    if (storage.isDemoMode()) return demoPlaceholder(id);
    const cacheKey = `thumb:${id}`;
    const cached = this.urlCache.get(cacheKey);
    if (cached && cached.expiresAt - URL_REFRESH_MARGIN_MS > Date.now()) return cached.url;

    try {
      const set = await this.loadThumbSet();
      if (!set.has(id)) return null;
      const uid = await this.requireUid();
      const { data, error } = await cloud.storage.createSignedUrl(
        this.thumbPath(uid, id),
        SIGNED_URL_TTL_SECONDS
      );
      if (error || !data?.signedUrl) return null;
      this.urlCache.set(cacheKey, {
        url: data.signedUrl,
        expiresAt: Date.now() + SIGNED_URL_TTL_SECONDS * 1000,
      });
      return data.signedUrl;
    } catch {
      return null;
    }
  }

  /** 列表/网格用的展示地址：有缩略图就用缩略图，没有则回退原图。 */
  async getDisplayUrl(id: string): Promise<string | null> {
    if (storage.isDemoMode()) return demoPlaceholder(id);
    try {
      const set = await this.loadThumbSet();
      if (set.has(id)) {
        const thumb = await this.getThumbUrl(id);
        if (thumb) return thumb;
      }
    } catch {
      /* 缩略图索引不可用时静默回退原图 */
    }
    return this.getImageUrl(id);
  }

  /**
   * 为历史照片补生成缩略图。
   * 存量照片是旧的 1600px、无缩略图，首次浏览列表仍会加载原图；
   * 跑一次本方法后即可享受同样的加载速度。
   *
   * options.onlyIds：只处理给定集合内的图片，避免把未被引用的孤儿文件也下载一遍。
   * options.limit：单次最多处理多少张，供自动维护分批消化，避免一次性拉满带宽。
   */
  async backfillThumbnails(
    onProgress?: (done: number, total: number) => void,
    options?: { onlyIds?: Set<string>; limit?: number }
  ): Promise<{ total: number; created: number; failed: number; createdIds: string[]; reason?: string }> {
    const uid = await this.requireUid();
    const all = await this.getAllImages();
    const set = await this.loadThumbSet();
    const pool = options?.onlyIds ? all.filter((record) => options.onlyIds!.has(record.id)) : all;
    // 同一 ID 只处理一次：数组里若出现重复项，重复上传只会白耗流量
    const seen = new Set<string>();
    let missing = pool.filter((record) => {
      if (!record.id || set.has(record.id) || seen.has(record.id)) return false;
      seen.add(record.id);
      return true;
    });
    if (options?.limit && options.limit > 0 && missing.length > options.limit) {
      missing = missing.slice(0, options.limit);
    }

    let created = 0;
    let failed = 0;
    let reason = '';
    const createdIds: string[] = [];
    for (let i = 0; i < missing.length; i++) {
      const id = missing[i].id;
      try {
        const { data: blob, error: downloadError } = await cloud.storage.download(this.objectPath(uid, id));
        if (!blob) {
          failed += 1;
          reason ||= `download(${id}): ${downloadError?.message || 'empty'}`;
        } else if (await this.uploadThumbnail(uid, id, blob)) {
          created += 1;
          createdIds.push(id);
        } else {
          failed += 1;
          reason ||= `upload(${id})`;
        }
      } catch (error) {
        failed += 1;
        reason ||= `exception(${id}): ${error instanceof Error ? error.message : String(error)}`;
      }
      onProgress?.(i + 1, missing.length);
    }
    return { total: missing.length, created, failed, createdIds, reason: reason || undefined };
  }

  /**
   * 批量删除原图（连同缩略图），返回成功数量。
   * 按批提交以减少请求次数；整批失败时逐条重试，避免因某个副文件缺失导致整批不删。
   */
  async deleteImages(ids: string[], chunkSize: number = 40): Promise<number> {
    const uid = await this.requireUid();
    const thumbSet = await this.loadThumbSet();
    const unique = Array.from(new Set(ids.filter(Boolean)));
    let removed = 0;

    for (let start = 0; start < unique.length; start += chunkSize) {
      const chunk = unique.slice(start, start + chunkSize);
      const paths = chunk.flatMap((id) => {
        const list = [this.objectPath(uid, id)];
        if (thumbSet.has(id)) list.push(this.thumbPath(uid, id));
        return list;
      });
      const { error } = await cloud.storage.remove(paths);
      if (!error) {
        removed += chunk.length;
      } else {
        // 整批失败时逐条处理：主图与缩略图分别尝试，绝不能只删主图而把缩略图留下
        for (const id of chunk) {
          const hasThumb = thumbSet.has(id);
          const pair = hasThumb ? [this.objectPath(uid, id), this.thumbPath(uid, id)] : [this.objectPath(uid, id)];
          const pairResult = await cloud.storage.remove(pair);
          if (!pairResult.error) {
            removed += 1;
            continue;
          }
          const mainResult = await cloud.storage.remove([this.objectPath(uid, id)]);
          if (!mainResult.error) removed += 1;
          if (hasThumb) {
            // 尽力删掉缩略图，避免主图删除后留下永远无人引用的缩略图文件
            await cloud.storage.remove([this.thumbPath(uid, id)]);
          }
        }
      }
      chunk.forEach((id) => {
        this.urlCache.delete(id);
        this.urlCache.delete(`thumb:${id}`);
        this.thumbSet?.delete(id);
      });
    }

    return removed;
  }

  async getImage(id: string): Promise<ImageRecord | null> {
    const uid = await this.requireUid();
    const { data: blob, error } = await cloud.storage.download(this.objectPath(uid, id));
    if (error || !blob) return null;
    return {
      id,
      data: blob,
      type: blob.type || 'image/jpeg',
      size: blob.size,
      createdAt: new Date().toISOString(),
    };
  }

  async getImageUrl(id: string): Promise<string | null> {
    if (storage.isDemoMode()) return demoPlaceholder(id);
    const cached = this.urlCache.get(id);
    if (cached && cached.expiresAt - URL_REFRESH_MARGIN_MS > Date.now()) return cached.url;

    try {
      const uid = await this.requireUid();
      const { data, error } = await cloud.storage.createSignedUrl(
        this.objectPath(uid, id),
        SIGNED_URL_TTL_SECONDS
      );
      if (error || !data?.signedUrl) return null;
      this.urlCache.set(id, {
        url: data.signedUrl,
        expiresAt: Date.now() + SIGNED_URL_TTL_SECONDS * 1000,
      });
      return data.signedUrl;
    } catch {
      return null;
    }
  }

  /**
   * 批量签发同一类对象的 URL（一次请求换多张图的地址）。
   *
   * 逐张调用 createSignedUrl 会为每张图各发一次请求：列表 20 多张图就是 40+ 次往返，
   * 即使并发也受浏览器连接数限制，首屏图片要等 1–2 秒。批量接口只需 1 次往返。
   * 命中未过期缓存的直接跳过；批量失败时返回已命中的部分（调用方回退单张即可）。
   */
  private async signBatch(kind: 'img' | 'thumb', ids: string[]): Promise<Record<string, string>> {
    const keyOf = (id: string) => (kind === 'thumb' ? `thumb:${id}` : id);
    const result: Record<string, string> = {};
    const need: string[] = [];
    for (const id of Array.from(new Set(ids))) {
      if (!id) continue;
      const cached = this.urlCache.get(keyOf(id));
      if (cached && cached.expiresAt - URL_REFRESH_MARGIN_MS > Date.now()) result[id] = cached.url;
      else need.push(id);
    }
    if (need.length === 0) return result;

    const uid = await this.requireUid();
    const paths = need.map((id) =>
      kind === 'thumb' ? this.thumbPath(uid, id) : this.objectPath(uid, id)
    );
    try {
      const { data, error } = await cloud.storage.createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);
      if (error || !data) throw new Error(error?.message ?? '批量签名失败');
      const byPath = new Map<string, string>();
      data.forEach((row) => {
        const p = row?.path ?? '';
        if (p && row?.signedUrl) byPath.set(p.replace(/^\/+/, ''), row.signedUrl);
      });
      need.forEach((id, i) => {
        const row = data[i];
        const url =
          byPath.get(paths[i]) ||
          (row?.path === paths[i] || row?.path === null || row?.path === undefined ? row?.signedUrl : null) ||
          row?.signedUrl ||
          null;
        if (!url) return;
        result[id] = url;
        this.urlCache.set(keyOf(id), {
          url,
          expiresAt: Date.now() + SIGNED_URL_TTL_SECONDS * 1000,
        });
      });
    } catch {
      /* 批量失败：调用方拿到空映射后回退到逐张方法 */
    }
    return result;
  }

  async getImageUrls(ids: string[]): Promise<Record<string, string>> {
    if (storage.isDemoMode()) {
      const out: Record<string, string> = {};
      ids.forEach((id) => (out[id] = demoPlaceholder(id)));
      return out;
    }
    return this.signBatch('img', ids);
  }

  /**
   * 列表/网格批量展示地址：有缩略图的走缩略图（480px），其余回退原图。
   * 整个列表最多 2 次签名请求（缩略图 1 次 + 原图 1 次），取代逐张签发。
   */
  async getDisplayUrls(ids: string[]): Promise<Record<string, string>> {
    if (storage.isDemoMode()) {
      const out: Record<string, string> = {};
      ids.forEach((id) => (out[id] = demoPlaceholder(id)));
      return out;
    }
    const unique = Array.from(new Set(ids.filter(Boolean)));
    if (unique.length === 0) return {};

    let thumbIds: string[] = [];
    try {
      const set = await this.loadThumbSet();
      thumbIds = unique.filter((id) => set.has(id));
    } catch {
      /* 缩略图索引不可用则全部回退原图 */
    }

    const thumbMap = thumbIds.length > 0 ? await this.signBatch('thumb', thumbIds) : {};
    const rest = unique.filter((id) => !thumbMap[id]);
    const imgMap = rest.length > 0 ? await this.signBatch('img', rest) : {};
    return { ...imgMap, ...thumbMap };
  }

  async deleteImage(id: string): Promise<void> {
    const uid = await this.requireUid();
    this.urlCache.delete(id);
    this.urlCache.delete(`thumb:${id}`);
    // 原图与缩略图一次请求删掉；缩略图不存在时整批可能失败，此时单独重试主图，
    // 避免只因副文件缺失就删不掉照片
    const fullPath = this.objectPath(uid, id);
    const thumbPath = this.thumbPath(uid, id);
    const { error } = await cloud.storage.remove([fullPath, thumbPath]);
    this.thumbSet?.delete(id);
    if (error) {
      // 主图与缩略图分开删：某个副文件缺失不能连累主图，也不能把另一个留下
      const { error: mainError } = await cloud.storage.remove([fullPath]);
      const { error: thumbError } = await cloud.storage.remove([thumbPath]);
      if (mainError && thumbError) throw new Error(mainError.message);
    }
  }

  async getAllImages(): Promise<ImageRecord[]> {
    const uid = await this.requireUid();
    const { files, shape } = await listAllFiles(`users/${uid}/${IMAGE_PREFIX}`);
    if (shape) lastListShape = shape;
    return files.map((file) => ({
      // list 返回的可能是相对名，也可能带完整路径，统一取最后一段
      id: ((file?.name as string) ?? '').split('/').pop() ?? '',
      data: new Blob(),
      type: ((file?.metadata?.mimetype as string | undefined) ?? 'image/jpeg'),
      size: Number(file?.metadata?.size) || 0,
      createdAt: (file?.created_at as string) ?? new Date().toISOString(),
    }));
  }

  async getImagesByPrefix(prefix: string): Promise<ImageRecord[]> {
    const allImages = await this.getAllImages();
    return allImages.filter((img) => img.id.startsWith(prefix));
  }

  async compressImage(
    file: File,
    maxWidth: number = 1200,
    maxHeight: number = 1200,
    quality: number = 0.82
  ): Promise<File> {
    if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;

    return new Promise((resolve) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;

        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, width, height);

        URL.revokeObjectURL(objectUrl);

        canvas.toBlob(
          (blob) => {
            if (blob) {
              const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
              resolve(new File([blob], name, { type: 'image/jpeg' }));
            } else {
              resolve(file);
            }
          },
          'image/jpeg',
          quality
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      };
      img.src = objectUrl;
    });
  }

  async createThumbnail(file: File, size: number = 400): Promise<File> {
    return this.compressImage(file, size, size);
  }

  async saveImages(files: File[], prefix: string = 'img'): Promise<string[]> {
    const ids: string[] = [];
    for (const file of files) {
      ids.push(await this.saveImage(file, prefix));
    }
    return ids;
  }

  async exportAllImages(): Promise<Record<string, Blob>> {
    const uid = await this.requireUid();
    const { files } = await listAllFiles(`users/${uid}/${IMAGE_PREFIX}`);
    const result: Record<string, Blob> = {};

    for (const file of files) {
      const name = (file?.name as string) ?? '';
      if (!name) continue;
      const { data: blob } = await cloud.storage.download(this.objectPath(uid, name));
      if (blob) result[name] = blob;
    }
    return result;
  }

  async importImages(images: Record<string, Blob>): Promise<void> {
    const uid = await this.requireUid();
    for (const [id, data] of Object.entries(images)) {
      const file = new File([data], id, { type: data.type || 'image/jpeg' });
      // 历史导出包里若混有 HEIC（旧版可能原样上传过），同样在此收敛为 JPEG
      const payload = await this.prepareOriginal(await this.normalizeForUpload(file));
      const { error } = await cloud.storage.upload(this.objectPath(uid, id), payload, {
        contentType: payload.type || 'image/jpeg',
        upsert: true,
      });
      if (error) throw new Error(error.message);
      await this.uploadThumbnail(uid, id, payload);
    }
  }

  async clearAllImages(): Promise<void> {
    const uid = await this.requireUid();
    const records = await this.getAllImages();
    const paths = records
      .filter((r) => r.id)
      .flatMap((r) => [this.objectPath(uid, r.id), this.thumbPath(uid, r.id)]);
    if (paths.length > 0) await cloud.storage.remove(paths);
    this.urlCache.clear();
    this.thumbSet = new Set<string>();
  }
}

export const imageManager = new ImageManager();
