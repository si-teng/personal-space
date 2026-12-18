import React from 'react';
import { Loader2 } from 'lucide-react';

/**
 * 导入 / 导出等耗时操作的全屏缓冲遮罩。
 *
 * 作用：
 * - 点击后立刻出现，明确告诉用户「操作已开始」，避免以为没反应而重复点击；
 * - 覆盖整个视口，天然拦截一切底层点击（按钮 / 菜单 / 链接）；
 * - 支持显示阶段文案与进度条（percent 有值时才显示）。
 */
export interface BusyState {
  title: string;
  detail?: string;
  /** 0-100；不传或传 null 时只显示转圈与文案 */
  percent?: number | null;
}

export function BusyOverlay({ state }: { state: BusyState | null }): JSX.Element | null {
  if (!state) return null;
  const percent =
    typeof state.percent === 'number' && Number.isFinite(state.percent)
      ? Math.max(0, Math.min(100, Math.round(state.percent)))
      : null;

  return (
    <div
      className="fixed inset-0 z-[160] bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="alertdialog"
      aria-busy="true"
      aria-live="polite"
      aria-label={state.title}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="w-full max-w-[300px] bg-white rounded-2xl border border-stone-100 shadow-2xl px-5 py-6 flex flex-col items-center text-center">
        <Loader2 size={28} className="animate-spin text-indigo-600" />
        <p className="mt-3 text-sm font-medium text-stone-800">{state.title}</p>
        {state.detail && (
          <p className="mt-1 text-xs text-stone-400 leading-relaxed break-all">{state.detail}</p>
        )}
        {percent !== null && (
          <div className="mt-4 w-full">
            <div className="h-1.5 w-full rounded-full bg-stone-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-500 transition-[width] duration-200"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-stone-400 tabular-nums">{percent}%</p>
          </div>
        )}
      </div>
    </div>
  );
}
