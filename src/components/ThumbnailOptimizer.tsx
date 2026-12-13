import React, { useState } from 'react';
import { Loader2, ImageDown, CheckCircle2, AlertCircle } from 'lucide-react';
import { imageManager } from '../utils/imageManager';

/**
 * 为历史照片补生成缩略图。
 *
 * 缩略图只在「新上传」时生成，存量照片（旧版上传、旧站导入）没有缩略图，
 * 列表仍会加载原图，加载速度与改造前一致。跑一次本项即可补齐，
 * 之后所有列表、网格、编辑预览都走小图。
 *
 * 为什么不做成自动：补图需要「下载原图 → 压缩 → 上传」，一批照片会消耗
 * 一段可观的流量。把它交到用户手上、显示进度，比在后台静默跑更可控。
 */
export const ThumbnailOptimizer: React.FC = () => {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const run = async () => {
    if (running) return;
    setRunning(true);
    setMessage(null);
    setFailed(false);
    setProgress({ done: 0, total: 0 });
    try {
      const result = await imageManager.backfillThumbnails((done, total) =>
        setProgress({ done, total })
      );
      if (result.total === 0) {
        setMessage('所有照片都已有缩略图，无需处理');
      } else {
        const text =
          result.failed > 0
            ? `已生成 ${result.created}/${result.total} 张缩略图，${result.failed} 张失败，可重试`
            : `已为 ${result.created} 张照片生成缩略图`;
        setMessage(text);
        setFailed(result.failed > 0);
      }
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : '生成失败，请稍后重试');
    } finally {
      setRunning(false);
      setProgress({ done: 0, total: 0 });
    }
  };

  const label = running
    ? progress.total > 0
      ? `正在生成 ${progress.done}/${progress.total}…`
      : '正在准备…'
    : '优化历史照片加载';

  return (
    <>
      <button
        type="button"
        onClick={run}
        disabled={running}
        className="w-full px-4 py-2 text-left text-sm text-stone-600 hover:bg-stone-50 disabled:opacity-50 flex items-center gap-2"
        title="为已上传的旧照片生成缩略图，列表加载会明显变快"
      >
        {running ? (
          <Loader2 size={14} className="animate-spin text-stone-400" />
        ) : (
          <ImageDown size={14} className="text-stone-400" />
        )}
        {label}
      </button>

      {message && (
        <div
          className={`mx-2 mb-2 flex items-start gap-1.5 px-2.5 py-2 rounded-lg text-[11px] leading-relaxed ${
            failed ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'
          }`}
        >
          {failed ? (
            <AlertCircle size={12} className="mt-0.5 shrink-0" />
          ) : (
            <CheckCircle2 size={12} className="mt-0.5 shrink-0" />
          )}
          <span className="flex-1">{message}</span>
        </div>
      )}
    </>
  );
};
