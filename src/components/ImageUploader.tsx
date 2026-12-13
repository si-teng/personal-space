import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Upload, X, Loader2, Star, AlertCircle, ImageOff } from 'lucide-react';
import { imageManager } from '../utils/imageManager';
import { coverAfterRemoval, newMediaId } from '../utils/media';

interface ImageUploaderProps {
  images: string[];
  onChange: (images: string[]) => void;
  /** 当前封面 ID；不传则视为第 0 张 */
  coverId?: string;
  /** 用户点击「设为封面」时回调 */
  onCoverChange?: (id: string) => void;
  maxImages?: number;
  maxWidth?: number;
  maxHeight?: number;
  /** 每成功上传一张就回调，父组件可据此记录「本次会话新增」，取消时清理 */
  onUploaded?: (id: string) => void;
  /** 无图时的提示文案 */
  emptyLabel?: string;
  emptyHint?: string;
  /** 只读模式（例如详情页展示）不渲染上传与删除 */
  readOnly?: boolean;
  /**
   * 上传时就使用的文件 ID 前缀，必须与所属业务一致（gallery / inventory / manual）。
   *
   * 这样照片一落地就是最终文件名，保存时只需写元数据，不必再「下载 → 重新压缩 →
   * 重新上传 → 删旧文件」。上一版上传用 img_ 前缀、保存时改名，一张 600KB 的照片
   * 要白跑三趟网络，多图时保存耗时以十秒计，用户只能看到按钮毫无反应。
   */
  uploadPrefix?: string;
  /** 上传状态回调：父组件据此禁用保存按钮，避免上传未完成就提交 */
  onUploadingChange?: (uploading: boolean) => void;
}

/**
 * 图片选择与排序组件。
 *
 * 与上一版的关键差别：
 * 1. 删除是「纯视图操作」——只从数组移除，不碰云存储。文件的真正删除交给父组件
 *    在保存时按差集统一处理；用户点取消则文件原样保留。上一版删一张就立刻删云文件，
 *    取消编辑后记录还在、文件已没，再打开就是破图。
 * 2. 删除按钮在触屏设备上常显，并需要二次点击确认，避免误触把照片删光。
 * 3. 支持显式指定封面，删除封面后由父组件按同一套规则回落。
 * 4. 无图时只渲染一个占位上传区（上一版会同时出现格子和大空区，两个入口）。
 */
export const ImageUploader: React.FC<ImageUploaderProps> = ({
  images,
  onChange,
  coverId,
  onCoverChange,
  maxImages = 10,
  // 与 imageManager 的全局上限一致：1600 在 1080p 以上屏幕查看大图会明显发软
  maxWidth = 2560,
  maxHeight = 2560,
  onUploaded,
  emptyLabel = '还没有照片',
  emptyHint = '点击选择，或直接把图片拖进来',
  readOnly = false,
  uploadPrefix = 'img',
  onUploadingChange,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0 });
  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef<Record<string, string>>({});
  const pendingTimer = useRef<number | null>(null);

  const signature = images.join('|');
  const activeCover = useMemo(() => {
    if (images.length === 0) return null;
    if (coverId && images.includes(coverId)) return coverId;
    return images[0];
  }, [signature, coverId]);

  // 签名 URL 批量加载：已拿到的复用，失败的单独标记，避免每轮重复请求。
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const fetched: Record<string, string> = {};
      const failed: string[] = [];
      await Promise.all(
        images.map(async (id) => {
          if (urlsRef.current[id]) {
            fetched[id] = urlsRef.current[id];
            return;
          }
          try {
            // 编辑区是 aspect-square 小格，取缩略图即可；无缩略图时自动回退原图
            const url = await imageManager.getDisplayUrl(id);
            if (url) fetched[id] = url;
            else failed.push(id);
          } catch {
            failed.push(id);
          }
        })
      );
      if (cancelled) return;
      urlsRef.current = { ...urlsRef.current, ...fetched };
      setUrls(urlsRef.current);
      setFailedIds(failed);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [signature]);

  useEffect(() => {
    return () => {
      if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current);
    };
  }, []);

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(null), 6000);
  }, []);

  const handleFiles = useCallback(
    async (files: FileList) => {
      if (readOnly) return;
      const slots = maxImages - images.length;
      if (slots <= 0) {
        showNotice(`最多只能放 ${maxImages} 张照片`);
        return;
      }

      const candidates = Array.from(files)
        .filter((f) => f.type.startsWith('image/'))
        .slice(0, slots);

      if (candidates.length === 0) {
        showNotice('没有可用的图片文件');
        return;
      }

      setUploading(true);
      onUploadingChange?.(true);
      setUploadProgress({ done: 0, total: candidates.length });

      const added: string[] = [];
      const failures: string[] = [];

      for (let i = 0; i < candidates.length; i++) {
        const file = candidates[i];
        try {
          const id = await imageManager.saveImage(file, uploadPrefix, newMediaId(uploadPrefix), {
            maxWidth,
            maxHeight,
          });
          added.push(id);
          onUploaded?.(id);
        } catch (error) {
          failures.push(file.name);
          console.error('[ImageUploader] 上传失败', file.name, error);
        }
        setUploadProgress({ done: i + 1, total: candidates.length });
      }

      if (added.length > 0) onChange([...images, ...added]);
      if (failures.length > 0) {
        showNotice(
          failures.length === candidates.length
            ? `上传失败：${failures[0]}${failures.length > 1 ? ` 等 ${failures.length} 个文件` : ''}`
            : `${failures.length} 个文件上传失败，其余已添加`
        );
      }

      setUploading(false);
      onUploadingChange?.(false);
      setUploadProgress({ done: 0, total: 0 });
    },
    [images, maxImages, maxWidth, maxHeight, onChange, onUploaded, readOnly, showNotice, uploadPrefix, onUploadingChange]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer.files.length > 0) void handleFiles(e.dataTransfer.files);
    },
    [handleFiles]
  );

  const pickFile = () => {
    if (!readOnly && !uploading) fileInputRef.current?.click();
  };

  /** 第一次点击进入待确认态，2.5 秒内再点一次才真正移除。 */
  const requestRemove = (imageId: string) => {
    if (pendingRemoveId === imageId) {
      confirmRemove(imageId);
      return;
    }
    setPendingRemoveId(imageId);
    if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current);
    pendingTimer.current = window.setTimeout(() => setPendingRemoveId(null), 2500);
  };

  const confirmRemove = (imageId: string) => {
    if (pendingTimer.current !== null) {
      window.clearTimeout(pendingTimer.current);
      pendingTimer.current = null;
    }
    setPendingRemoveId(null);
    const next = images.filter((id) => id !== imageId);
    onChange(next);
    delete urlsRef.current[imageId];
    setUrls({ ...urlsRef.current });
    // 删掉的正是当前封面时，把封面交给剩余的第一张（或置空）
    if (activeCover === imageId) {
      const nextCover = coverAfterRemoval(images, activeCover ?? undefined, [imageId]);
      onCoverChange?.(nextCover ?? '');
    }
  };

  const renderCell = (imageId: string, index: number) => {
    const url = urls[imageId];
    const failed = failedIds.includes(imageId);
    const isCover = activeCover === imageId;
    const confirming = pendingRemoveId === imageId;

    return (
      <motion.div
        key={imageId}
        layout
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.92 }}
        className="relative aspect-square rounded-xl overflow-hidden bg-stone-100 group"
      >
        {failed ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-stone-400 bg-stone-50">
            <ImageOff size={20} />
            <span className="text-[10px]">加载失败</span>
          </div>
        ) : url ? (
          <img
            src={url}
            alt={`图片 ${index + 1}`}
            className="w-full h-full object-cover"
            loading="lazy"
            draggable={false}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-stone-400 animate-spin" />
          </div>
        )}

        {isCover && (
          <div className="absolute bottom-1.5 left-1.5 px-2 py-0.5 text-[10px] font-medium bg-indigo-600 text-white rounded-full shadow-sm">
            封面
          </div>
        )}

        {!readOnly && (
          <>
            <button
              type="button"
              onClick={() => requestRemove(imageId)}
              aria-label={confirming ? '再点一次确认删除' : '删除这张照片'}
              className={`absolute top-1.5 right-1.5 p-1.5 rounded-full text-white transition-all ${
                confirming
                  ? 'bg-red-500 opacity-100 scale-110'
                  : 'bg-stone-900/60 sm:opacity-0 sm:group-hover:opacity-100'
              }`}
            >
              {confirming ? <span className="text-[10px] px-0.5">确认</span> : <X size={14} />}
            </button>

            {!isCover && images.length > 1 && onCoverChange && (
              <button
                type="button"
                onClick={() => onCoverChange(imageId)}
                aria-label="设为封面"
                title="设为封面"
                className="absolute top-1.5 left-1.5 p-1.5 rounded-full bg-stone-900/60 text-white sm:opacity-0 sm:group-hover:opacity-100 transition-opacity hover:bg-indigo-600"
              >
                <Star size={13} />
              </button>
            )}
          </>
        )}
      </motion.div>
    );
  };

  const canAddMore = !readOnly && images.length < maxImages;

  return (
    <div className="w-full">
      {notice && (
        <div className="mb-3 flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 text-red-600 text-xs">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-red-400 hover:text-red-600">
            <X size={13} />
          </button>
        </div>
      )}

      {images.length === 0 ? (
        <div
          onClick={pickFile}
          onDrop={handleDrop}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          className={`w-full py-10 rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-2 transition-colors ${
            readOnly
              ? 'border-stone-200 bg-stone-50 cursor-default'
              : isDragging
              ? 'border-indigo-400 bg-indigo-50 cursor-pointer'
              : 'border-stone-300 bg-stone-50 hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer'
          }`}
        >
          {uploading ? (
            <>
              <Loader2 className="w-7 h-7 text-indigo-500 animate-spin" />
              <span className="text-xs text-stone-500">
                正在上传 {uploadProgress.done}/{uploadProgress.total}
              </span>
            </>
          ) : (
            <>
              <div className="w-12 h-12 rounded-2xl border-2 border-dashed border-stone-300 flex items-center justify-center">
                <Upload className="w-5 h-5 text-stone-400" strokeWidth={1.6} />
              </div>
              <p className="text-sm font-medium text-stone-500">{emptyLabel}</p>
              {!readOnly && <p className="text-xs text-stone-400">{emptyHint}</p>}
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
          <AnimatePresence initial={false}>{images.map((id, i) => renderCell(id, i))}</AnimatePresence>

          {canAddMore && (
            <motion.div
              layout
              onClick={pickFile}
              onDrop={handleDrop}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              className={`relative aspect-square rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                isDragging
                  ? 'border-indigo-400 bg-indigo-50'
                  : 'border-stone-300 bg-stone-50 hover:border-indigo-300 hover:bg-indigo-50/40'
              }`}
            >
              {uploading ? (
                <>
                  <Loader2 className="w-5 h-5 text-indigo-500 animate-spin" />
                  <span className="text-[10px] text-stone-500">
                    {uploadProgress.done}/{uploadProgress.total}
                  </span>
                </>
              ) : (
                <>
                  <Upload className="w-5 h-5 text-stone-400" strokeWidth={1.6} />
                  <span className="text-[10px] text-stone-400">添加</span>
                </>
              )}
            </motion.div>
          )}
        </div>
      )}

      {!readOnly && (
        <div className="mt-2 flex items-center justify-between text-[11px] text-stone-400">
          <span>{images.length > 1 ? '角标为封面的那张会显示在列表里；可点星标更换' : '\u00A0'}</span>
          <span>
            {images.length} / {maxImages}
          </span>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) void handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
};
