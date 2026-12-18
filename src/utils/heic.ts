import heifWasmUrl from 'libheif-js/libheif-wasm/libheif.wasm';

/**
 * HEIC / HEIF 转 JPEG。
 *
 * 为什么必须转换：HEIC 是苹果设备默认的照片格式，用 HEVC 编码，只有 Safari
 * 能直接解码。Chrome、Edge、Firefox 拿到 HEIC 时 `<img>` 与 canvas 都会失败，
 * 上传后就是一张打不开的破图。云端只存浏览器都能显示的 JPEG，是唯一稳妥做法。
 *
 * 解码有两条路，按「画质优先」排序：
 * 1. 浏览器原生解码（Safari）：走系统解码器，带完整色彩管理，直接 drawImage 到
 *    canvas 再编码为 JPEG；
 * 2. libheif-wasm：Chrome 等环境没有原生能力时兜底。wasm 约 1.4MB，按需加载，
 *    不选 HEIC 的用户不会下载。libheif 解码时会自动应用 irot/imir 变换，
 *    竖拍照片不会躺倒（已用 iPhone 样张验证：5712×4284 存储、4284×5712 输出）。
 *
 * 清晰度处理：只在解码后做**一次** JPEG 编码，长边上限 4096px、质量 0.92。
 * 与「先转 JPEG 再交给通用压缩流程」相比少一次重编码，避免双重有损的代际损失；
 * 4096px 已高于 iPhone 主摄之外的绝大多数用途，观感与原始文件无明显差异。
 *
 * 已知取舍：HEIC 常见 Display P3 宽色域与 HDR 增益图，转成 8bit sRGB JPEG 后
 * 会丢失 HDR 亮度与广色域信息，饱和色可能有轻微偏移。这是 JPEG 格式本身的上限，
 * 与主流转换工具（heic2any 等）行为一致，不影响分辨率与细节。
 */

const HEIC_EXTENSIONS = ['.heic', '.heif', '.hif'];
const IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.heic',
  '.heif',
  '.hif',
];

/** 是否为 HEIC/HEIF。优先看 MIME，扩展名兜底：部分系统给 HEIC 的 type 是空串。 */
export function isHeicFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (type === 'image/heic' || type === 'image/heif') return true;
  if (type === 'image/heic-sequence' || type === 'image/heif-sequence') return true;
  const name = (file.name || '').toLowerCase();
  return HEIC_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/**
 * 是否应当作为图片处理。
 *
 * 不能只用 `type.startsWith('image/')`：macOS 上部分 .heic 文件的 type 为空，
 * 会被直接过滤掉，用户只会看到「没有可用的图片文件」。
 */
export function isImageCandidate(file: File): boolean {
  if ((file.type || '').toLowerCase().startsWith('image/')) return true;
  const name = (file.name || '').toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => name.endsWith(ext));
}

interface ConvertOptions {
  /** JPEG 质量，默认 0.92（与项目其它 JPEG 输出的上限一致） */
  quality?: number;
  /** 长边像素上限，默认 4096；只缩小不放大 */
  maxEdge?: number;
}

/** 把任意一张 HEIC 转成 JPEG File；无法解码时抛出可展示给用户的中文错误。 */
export async function convertHeicToJpeg(file: File, options: ConvertOptions = {}): Promise<File> {
  const quality = options.quality ?? 0.92;
  const maxEdge = options.maxEdge ?? 4096;

  const native = await decodeNatively(file);
  let blob: Blob | null = null;

  if (native) {
    const width = 'naturalWidth' in native ? native.naturalWidth : native.width;
    const height = 'naturalHeight' in native ? native.naturalHeight : native.height;
    blob = await drawToJpeg(native, width, height, maxEdge, quality);
    if ('close' in native && typeof native.close === 'function') native.close();
  }

  // 原生解码不可用（Chrome/Edge/Firefox）或画布超限失败时，交给 libheif
  if (!blob) blob = await decodeWithLibheif(file, maxEdge, quality);

  return new File([blob], toJpegName(file.name), {
    type: 'image/jpeg',
    lastModified: file.lastModified,
  });
}

function toJpegName(name: string): string {
  const base = (name || 'photo').replace(/\.[^./\\]+$/, '');
  return `${base || 'photo'}.jpg`;
}

type NativeImage = ImageBitmap | HTMLImageElement;

/**
 * 尝试用浏览器自身解码 HEIC。
 * Chrome 的 createImageBitmap 会直接 reject，这条分支就自然跳过了。
 */
async function decodeNatively(file: File): Promise<NativeImage | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    return await createImageBitmap(file);
  } catch {
    return null;
  }
}

/** 画布超限（iOS Safari 16.7MP、部分安卓更低）时按 1/2 递减重试一次。 */
async function drawToJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxEdge: number,
  quality: number
): Promise<Blob | null> {
  if (!width || !height) return null;
  let scale = Math.min(1, maxEdge / Math.max(width, height));

  for (let attempt = 0; attempt < 2; attempt++) {
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality)
    );
    // 释放画布占用的显存/内存，24MP 级别不做这一步在移动端很吃紧
    canvas.width = 0;
    canvas.height = 0;
    if (blob) return blob;
    scale /= 2;
  }
  return null;
}

let libheifPromise: Promise<HeifModule> | null = null;

interface HeifImageLike {
  is_primary?: () => boolean;
  get_width: () => number;
  get_height: () => number;
  display: (data: ImageData, done: (result: ImageData | null) => void) => void;
  free?: () => void;
}

interface HeifModule {
  HeifDecoder: new () => { decode: (data: Uint8Array) => HeifImageLike[] };
}

/**
 * 懒加载 libheif-wasm。
 *
 * 用动态 import 单独切出 chunk：只有真正选了 HEIC 的用户才付出这 1.4MB 流量，
 * 其余用户的首屏体积一个字节都不增加。
 */
async function loadLibheif(): Promise<HeifModule> {
  if (!libheifPromise) {
    libheifPromise = (async () => {
      const glue = await import(
        /* webpackChunkName: "heic-decoder" */ 'libheif-js/libheif-wasm/libheif.js'
      );
      const factory = (glue as unknown as { default?: unknown }).default ?? glue;
      if (typeof factory !== 'function') throw new Error('HEIC 解码组件加载失败');
      const wasmBinary = await (await fetch(heifWasmUrl)).arrayBuffer();
      return (await (factory as (opts: { wasmBinary: ArrayBuffer }) => Promise<HeifModule>)({
        wasmBinary,
      })) as HeifModule;
    })().catch((error) => {
      libheifPromise = null; // 允许下一次重试
      throw error;
    });
  }
  return libheifPromise;
}

async function decodeWithLibheif(file: File, maxEdge: number, quality: number): Promise<Blob> {
  const libheif = await loadLibheif();
  const buffer = new Uint8Array(await file.arrayBuffer());

  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(buffer);
  if (!images || images.length === 0) {
    throw new Error('无法解析这个 HEIC 文件，可能已损坏');
  }

  const image = images.find((item) => item.is_primary?.()) ?? images[0];
  const width = image.get_width();
  const height = image.get_height();
  if (!width || !height) throw new Error('HEIC 图像尺寸异常，无法转换');

  const imageData = new ImageData(width, height);
  await new Promise<void>((resolve, reject) => {
    image.display(imageData, (result) => (result ? resolve() : reject(new Error('HEIC 解码失败'))));
  });
  images.forEach((item) => item.free?.());

  const blob = await imageDataToJpeg(imageData, maxEdge, quality);
  if (!blob) throw new Error('HEIC 转换失败，请换一张图片试试');
  return blob;
}

/**
 * ImageData → 缩放 → JPEG。
 * 优先用 createImageBitmap 让浏览器做缩放（比 putImageData + drawImage 省一块全尺寸画布）。
 */
async function imageDataToJpeg(
  data: ImageData,
  maxEdge: number,
  quality: number
): Promise<Blob | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(data);
      const blob = await drawToJpeg(bitmap, data.width, data.height, maxEdge, quality);
      bitmap.close();
      if (blob) return blob;
    } catch {
      /* 交由下面的兜底路径 */
    }
  }

  const full = document.createElement('canvas');
  full.width = data.width;
  full.height = data.height;
  const fullCtx = full.getContext('2d');
  if (!fullCtx) return null;
  fullCtx.putImageData(data, 0, 0);
  const blob = await drawToJpeg(full, data.width, data.height, maxEdge, quality);
  full.width = 0;
  full.height = 0;
  return blob;
}
