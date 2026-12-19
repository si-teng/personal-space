import React, { useEffect } from 'react';
import { Check, Palette, X } from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider';
import { THEMES, ThemeKey, getThemeMeta } from '../utils/theme';

export default function ThemeSwitcherModal(): JSX.Element | null {
  const { theme, switcherOpen, firstRun, setTheme, closeSwitcher } = useTheme();
  const current = getThemeMeta(theme);

  useEffect(() => {
    if (!switcherOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeSwitcher();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [switcherOpen, closeSwitcher]);

  if (!switcherOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[140] bg-black/50 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={closeSwitcher}
      role="presentation"
    >
      <div
        className="w-full max-w-[1120px] modal-sheet-92 overflow-y-auto rounded-2xl border border-stone-200 bg-warm-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="主题预览与切换"
      >
        {/* 标题区 */}
        <div className="flex items-start justify-between gap-3 sm:gap-4 px-4 sm:px-7 pt-5 sm:pt-7 pb-4 sm:pb-5">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-[0.22em] text-stone-400 uppercase mb-2 flex items-center gap-2">
              <Palette size={13} className="text-indigo-600" />
              {firstRun ? '欢迎来到个人空间' : 'Appearance · 外观'}
            </p>
            <h2 className="text-xl sm:text-2xl font-semibold text-stone-800 tracking-tight">
              {firstRun ? '先挑一套喜欢的主题' : '主题预览'}
            </h2>
            <p className="mt-1.5 text-sm text-stone-500 leading-relaxed">
              {firstRun
                ? '六套主题随时可切换。点击卡片立即预览整站效果，选择会自动保存到账号；之后也可以从右上角头像菜单里的「主题」重新打开。'
                : '点击任意主题即可实时预览整站效果，选择会自动保存到账号，并在下次登录时沿用。'}
            </p>
          </div>
          <button
            type="button"
            onClick={closeSwitcher}
            className="shrink-0 p-2 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors"
            aria-label="关闭主题预览"
          >
            <X size={20} />
          </button>
        </div>

        {/* 六套主题卡片：桌面 3 列 × 2 行 */}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3.5 px-4 sm:px-7 pb-4 sm:pb-5">
          {THEMES.map((meta) => {
            const active = meta.key === theme;
            return (
              <button
                key={meta.key}
                type="button"
                data-theme={meta.key}
                onClick={() => setTheme(meta.key)}
                aria-pressed={active}
                className={`group text-left rounded-2xl border p-2 sm:p-3 bg-white transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  active
                    ? 'border-indigo-500 ring-2 ring-indigo-500/25 -translate-y-0.5'
                    : 'border-stone-200 hover:border-stone-300 hover:-translate-y-0.5'
                }`}
              >
                {/* 迷你页面预览：嵌套 data-theme 让 CSS 变量在本卡片内独立生效 */}
                <div className="rounded-xl overflow-hidden border border-stone-200 bg-warm-white">
                  <div className="h-5 flex items-center gap-1 px-2 border-b border-stone-200 bg-white/70">
                    <span className="w-1.5 h-1.5 rounded-full bg-stone-300" />
                    <span className="w-1.5 h-1.5 rounded-full bg-stone-300" />
                    <span className="w-1.5 h-1.5 rounded-full bg-stone-300" />
                    <span className="ml-auto h-1.5 w-8 rounded-full bg-stone-100" />
                  </div>
                  <div className="p-2.5">
                    <div className="flex items-center justify-between mb-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-lg bg-indigo-600" />
                        <span className="text-[9px] font-semibold text-stone-800 tracking-wide">
                          个人空间
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="w-4 h-1.5 rounded-full bg-indigo-100" />
                        <span className="w-3 h-1.5 rounded-full bg-stone-100" />
                        <span className="w-3 h-3 rounded-full bg-indigo-100" />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {/* 左栏筛选 */}
                      <div className="w-[29%] space-y-1.5">
                        <div className="h-1.5 w-3/4 rounded-full bg-stone-300" />
                        <div className="h-3.5 rounded-lg bg-indigo-100" />
                        <div className="h-1.5 w-2/3 rounded-full bg-stone-200" />
                        <div className="h-1.5 w-1/2 rounded-full bg-stone-200" />
                        <div className="flex gap-1 pt-1">
                          <span className="h-2 w-4 rounded-full bg-indigo-500" />
                          <span className="h-2 w-4 rounded-full bg-stone-100 border border-stone-200" />
                          <span className="h-2 w-4 rounded-full bg-stone-100 border border-stone-200" />
                        </div>
                        <div className="flex items-center gap-1 pt-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
                          <span className="h-1 w-6 rounded-full bg-stone-200" />
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-stone-300" />
                          <span className="h-1 w-5 rounded-full bg-stone-200" />
                        </div>
                      </div>
                      {/* 右栏时间轴 */}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="h-1.5 w-1/3 rounded-full bg-stone-300" />
                        <div className="rounded-lg bg-white border border-stone-200 p-1.5 space-y-1">
                          <div className="flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
                            <span className="h-1.5 w-7 rounded-full bg-stone-300" />
                            <span className="ml-auto h-1.5 w-5 rounded-full bg-stone-100" />
                          </div>
                          <div className="h-1 w-full rounded-full bg-stone-200" />
                          <div className="h-1 w-11/12 rounded-full bg-stone-200" />
                          <div className="h-1 w-2/3 rounded-full bg-stone-200" />
                          <div className="grid grid-cols-3 gap-1 pt-0.5">
                            <div className="aspect-[4/3] rounded-md bg-stone-100" />
                            <div className="aspect-[4/3] rounded-md bg-stone-100" />
                            <div className="aspect-[4/3] rounded-md bg-stone-100" />
                          </div>
                          <div className="flex items-center gap-1 pt-0.5">
                            <span className="h-1.5 w-5 rounded-full bg-indigo-50 border border-indigo-100" />
                            <span className="h-1.5 w-4 rounded-full bg-indigo-50 border border-indigo-100" />
                          </div>
                        </div>
                        <div className="flex justify-end pt-0.5">
                          <span className="fab-accent w-5 h-5 rounded-full inline-block" />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 主题名称与说明 */}
                <div className="mt-3 px-0.5">
                  <div className="flex items-center justify-between gap-1 sm:gap-2">
                    <span className="flex items-baseline gap-1.5 min-w-0">
                      <span className="font-display text-sm sm:text-[15px] font-semibold text-stone-800 tracking-wide">{meta.name}</span>
                      {meta.badge && !active && (
                        <span className="text-[9px] tracking-[0.1em] text-indigo-700 border border-indigo-200 bg-indigo-50 rounded px-1 py-px leading-tight shrink-0">{meta.badge}</span>
                      )}
                    </span>
                    {active ? (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-indigo-600 shrink-0">
                        <Check size={12} strokeWidth={2.5} />
                        使用中
                      </span>
                    ) : (
                      <span className="text-[10px] tracking-wide text-stone-400 shrink-0">{meta.en}</span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-stone-500">{meta.tagline}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1 sm:gap-1.5">
                    {meta.swatches.map((color) => (
                      <span
                        key={color}
                        className="w-3 h-3 rounded-full border border-stone-300"
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* 底部：当前主题说明与完成按钮 */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 sm:px-7 py-3.5 sm:py-4 border-t border-stone-200 bg-white/60">
          <div className="flex-1 min-w-0">
            <p className="text-xs text-stone-500 leading-relaxed">
              <span className="font-semibold text-stone-700">当前：{current.name}</span>
              <span className="mx-1.5 text-stone-300">·</span>
              {current.note}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-400">默认主题为「晨白」，另有松墨、青瓷、靛青、绛纸、夜墨五套新主题，可随时在右上角头像菜单的「主题」入口重新切换。</p>
          </div>
          <button
            type="button"
            onClick={closeSwitcher}
            className="w-full sm:w-auto shrink-0 px-6 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 transition-colors"
          >
            {firstRun ? '就选这套' : '完成'}
          </button>
        </div>
      </div>
    </div>
  );
}
