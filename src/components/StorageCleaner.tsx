import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Trash2, CheckCircle2, AlertCircle } from 'lucide-react';
import { storage } from '../utils/storage';
import { imageManager } from '../utils/imageManager';
import { deleteMediaBatchQuietly } from '../utils/media';
import { GalleryItem, InventoryItem, STORAGE_KEYS, UserProfile } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

/**
 * 清理云存储中没有任何记录引用的图片。
 *
 * 为什么需要它：旧版保存流程会把每张新图「下载 → 再压缩 → 再上传 → 删原图」，
 * 用户因保存无反馈而反复点击，每一次都产出一批新的副本文件。这些副本不再被任何
 * 作品或台账引用，只能靠比对引用关系找出并删除。删除动作走的是当前登录账号的会话，
 * 与图片上传同一套权限，不依赖后台密钥。
 *
 * 安全边界：只删除「不被任何记录引用」的对象；引用集合覆盖相册、台账（含说明书图）
 * 与个人资料封面。执行前展示数量与体积，二次确认后才动手。
 */

const formatBytes = (bytes: number): string => {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

/** 汇总当前账号所有记录里被引用的图片 ID。 */
function collectReferencedIds(): Set<string> {
  const refs = new Set<string>();

  const gallery = storage.get<GalleryItem[]>(STORAGE_KEYS.GALLERY) || [];
  gallery.forEach((item) => (item.imageUrls || []).forEach((id) => refs.add(id)));

  const inventory = storage.get<InventoryItem[]>(STORAGE_KEYS.INVENTORY) || [];
  inventory.forEach((item) => {
    (item.imageUrls || []).forEach((id) => refs.add(id));
    if (item.manualImageId) refs.add(item.manualImageId);
  });

  const profile = storage.get<UserProfile>(STORAGE_KEYS.PROFILE);
  if (profile?.coverPath) refs.add(profile.coverPath);

  return refs;
}

interface Props {
  /** 清理完成后向上层报告结果，便于在页面上给出一条提示 */
  onDone?: (message: string) => void;
}

export const StorageCleaner: React.FC<Props> = ({ onDone }) => {
  const [scanning, setScanning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [orphans, setOrphans] = useState<{ ids: string[]; bytes: number }>({ ids: [], bytes: 0 });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const scan = async () => {
    if (scanning || deleting) return;
    setScanning(true);
    setFeedback(null);
    setFailed(false);
    try {
      const [all, refs] = [await imageManager.getAllImages(), collectReferencedIds()];
      const ids: string[] = [];
      let bytes = 0;
      all.forEach((file) => {
        // 列表接口在部分实现里会带上级目录，统一取文件名，避免拼错删除路径
        const raw = file.id || '';
        const id = raw.includes('/') ? raw.split('/').pop() || '' : raw;
        if (!id || refs.has(id)) return;
        ids.push(id);
        bytes += file.size || 0;
      });
      setOrphans({ ids, bytes });
      if (ids.length === 0) {
        setFeedback('云存储干净，没有未使用的图片');
        onDone?.('没有需要清理的图片');
      } else {
        setConfirmOpen(true);
      }
    } catch (error) {
      setFailed(true);
      setFeedback(error instanceof Error ? error.message : '扫描失败，请稍后重试');
    } finally {
      setScanning(false);
    }
  };

  const runCleanup = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const removed = await deleteMediaBatchQuietly(orphans.ids);
      const message =
        removed === orphans.ids.length
          ? `已清理 ${removed} 个未使用的图片，释放 ${formatBytes(orphans.bytes)}`
          : `已清理 ${removed}/${orphans.ids.length} 个，其余删除失败，可稍后重试`;
      setFailed(removed !== orphans.ids.length);
      setFeedback(message);
      onDone?.(message);
      setOrphans({ ids: [], bytes: 0 });
      setConfirmOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={scan}
        disabled={scanning || deleting}
        className="w-full px-4 py-2 text-left text-sm text-stone-600 hover:bg-stone-50 disabled:opacity-50 flex items-center gap-2"
        title="删除云存储中没有被任何作品或台账引用的图片"
      >
        {scanning ? <Loader2 size={14} className="animate-spin text-stone-400" /> : <Trash2 size={14} className="text-stone-400" />}
        {scanning ? '正在扫描…' : '清理未使用图片'}
      </button>

      {feedback && (
        <div
          className={`mx-2 mb-2 flex items-start gap-1.5 px-2.5 py-2 rounded-lg text-[11px] leading-relaxed ${
            failed ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'
          }`}
        >
          {failed ? <AlertCircle size={12} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={12} className="mt-0.5 shrink-0" />}
          <span className="flex-1">{feedback}</span>
        </div>
      )}

      {/* 面板挂在 body 上：菜单是 hover 显隐的容器，直接内联会被父级的 invisible 连带隐藏 */}
      {createPortal(
        <ConfirmDialog
          open={confirmOpen}
          title={`清理 ${orphans.ids.length} 个未使用的图片？`}
          message={
            <>
              这些文件已不被任何作品、台账或封面引用，合计占用 <strong>{formatBytes(orphans.bytes)}</strong>。
              删除后不可恢复，但不会影响正在展示的照片。
            </>
          }
          confirmText="确认清理"
          busy={deleting}
          onConfirm={runCleanup}
          onCancel={() => setConfirmOpen(false)}
        />,
        document.body
      )}
    </>
  );
};
