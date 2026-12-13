import { cloud } from '../cloud/client';
import { fetchOwnerUid } from '../cloud/accountLinking';
import { storage } from './storage';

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

  async saveImage(
    file: File,
    prefix: string = 'img',
    customId?: string,
    options?: { maxWidth?: number; maxHeight?: number }
  ): Promise<string> {
    if (storage.isDemoMode()) throw new Error('体验模式下无法上传图片，登录后即可保存到云端');
    const uid = await this.requireUid();
    const id = customId || `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

    // 调用方显式要求尺寸（头像等）才重编码；否则保持原始画质
    const payload =
      options?.maxWidth || options?.maxHeight
        ? await this.compressImage(
            file,
            options.maxWidth ?? FULL_MAX_EDGE,
            options.maxHeight ?? FULL_MAX_EDGE,
            FULL_QUALITY
          )
        : await this.prepareOriginal(file);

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
        const { data, error } = await cloud.storage.list(`users/${uid}/${THUMB_PREFIX}`, { limit: 1000 });
        if (error || !data) return new Set<string>();
        const set = new Set<string>();
        data.forEach((file) => {
          const name = (file.name ?? '').split('/').pop();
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
   */
  async backfillThumbnails(
    onProgress?: (done: number, total: number) => void
  ): Promise<{ total: number; created: number; failed: number }> {
    const uid = await this.requireUid();
    const all = await this.getAllImages();
    const set = await this.loadThumbSet();
    const missing = all.filter((record) => record.id && !set.has(record.id));

    let created = 0;
    let failed = 0;
    for (let i = 0; i < missing.length; i++) {
      const id = missing[i].id;
      try {
        const { data: blob } = await cloud.storage.download(this.objectPath(uid, id));
        if (!blob) {
          failed += 1;
        } else if (await this.uploadThumbnail(uid, id, blob)) {
          created += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
      onProgress?.(i + 1, missing.length);
    }
    return { total: missing.length, created, failed };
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

  async deleteImage(id: string): Promise<void> {
    const uid = await this.requireUid();
    this.urlCache.delete(id);
    this.urlCache.delete(`thumb:${id}`);
    // 原图与缩略图一次请求删掉；缩略图不存在时整批可能失败，此时单独重试主图，
    // 避免只因副文件缺失就删不掉照片
    const fullPath = this.objectPath(uid, id);
    const { error } = await cloud.storage.remove([fullPath, this.thumbPath(uid, id)]);
    this.thumbSet?.delete(id);
    if (error) {
      const { error: retryError } = await cloud.storage.remove([fullPath]);
      if (retryError) throw new Error(retryError.message);
    }
  }

  async getAllImages(): Promise<ImageRecord[]> {
    const uid = await this.requireUid();
    const { data, error } = await cloud.storage.list(`users/${uid}/${IMAGE_PREFIX}`, {
      limit: 1000,
    });
    if (error || !data) return [];
    return data.map((file) => ({
      // list 返回的可能是相对名，也可能带完整路径，统一取最后一段
      id: (file.name ?? '').split('/').pop() ?? '',
      data: new Blob(),
      type: (file.metadata?.mimetype as string | undefined) ?? 'image/jpeg',
      size: (file.metadata?.size as number | undefined) ?? 0,
      createdAt: file.created_at ?? new Date().toISOString(),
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
    const { data, error } = await cloud.storage.list(`users/${uid}/${IMAGE_PREFIX}`, {
      limit: 1000,
    });
    const result: Record<string, Blob> = {};
    if (error || !data) return result;

    for (const file of data) {
      const name = file.name ?? '';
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
      const payload = await this.prepareOriginal(file);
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
