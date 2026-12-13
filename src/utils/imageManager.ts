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

class ImageManager {
  private urlCache: Map<string, { url: string; expiresAt: number }> = new Map();
  private uid: string | null = null;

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

  /** 登出时调用，清空用户身份与签名 URL 缓存。 */
  reset(): void {
    this.uid = null;
    this.urlCache.clear();
  }

  async init(): Promise<void> {
    await this.requireUid();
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
    const compressed = await this.compressImage(file, options?.maxWidth ?? 1600, options?.maxHeight ?? 1600);
    const { error } = await cloud.storage.upload(this.objectPath(uid, id), compressed, {
      contentType: compressed.type || 'image/jpeg',
      cacheControl: '3600',
      upsert: true,
      metadata: { purpose: prefix },
    });
    if (error) throw new Error(error.message);
    this.urlCache.delete(id);
    return id;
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
    const { error } = await cloud.storage.remove([this.objectPath(uid, id)]);
    if (error) throw new Error(error.message);
  }

  async getAllImages(): Promise<ImageRecord[]> {
    const uid = await this.requireUid();
    const { data, error } = await cloud.storage.list(`users/${uid}/${IMAGE_PREFIX}`, {
      limit: 1000,
    });
    if (error || !data) return [];
    return data.map((file) => ({
      id: file.name ?? '',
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

  async compressImage(file: File, maxWidth: number = 1200, maxHeight: number = 1200): Promise<File> {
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
          0.82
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
      const compressed = await this.compressImage(file, 1600, 1600);
      const { error } = await cloud.storage.upload(this.objectPath(uid, id), compressed, {
        contentType: compressed.type || 'image/jpeg',
        upsert: true,
      });
      if (error) throw new Error(error.message);
    }
  }

  async clearAllImages(): Promise<void> {
    const uid = await this.requireUid();
    const records = await this.getAllImages();
    const paths = records.filter((r) => r.id).map((r) => this.objectPath(uid, r.id));
    if (paths.length > 0) await cloud.storage.remove(paths);
    this.urlCache.clear();
  }
}

export const imageManager = new ImageManager();
