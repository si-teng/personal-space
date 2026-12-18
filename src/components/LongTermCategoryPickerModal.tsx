import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Check } from 'lucide-react';
import { LongTermMatter } from '../types';
import { catColor, resolveDisplayedCategories } from '../utils/longterm';
import { isTopModalLayer, popModalLayer, pushModalLayer } from '../utils/modalStack';

const LAYER_ID = 'longterm-category-picker';

interface LongTermCategoryPickerModalProps {
  matter: LongTermMatter;
  /** 分类 → 记录页数 */
  counts: Map<string, number>;
  onCancel: () => void;
  onSave: (categoryIds: string[]) => void;
}

/**
 * 「设置展示分类」弹窗：分类超过 3 项时，从中选 3 项分别放在三条时间轴上。
 * 已选满 3 项时需先取消一项，才能勾选其他分类替换。
 */
export const LongTermCategoryPickerModal: React.FC<LongTermCategoryPickerModalProps> = ({
  matter,
  counts,
  onCancel,
  onSave,
}) => {
  const maxSelectable = Math.min(3, matter.categories.length);
  const [selected, setSelected] = useState<string[]>(() =>
    resolveDisplayedCategories(matter).map((item) => item.id)
  );
  const [hint, setHint] = useState('');
  const hintTimer = useRef<number | null>(null);

  useEffect(() => {
    pushModalLayer(LAYER_ID);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !isTopModalLayer(LAYER_ID)) return;
      event.preventDefault();
      onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      popModalLayer(LAYER_ID);
    };
  }, [onCancel]);

  useEffect(() => {
    return () => {
      if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    };
  }, []);

  const full = selected.length >= maxSelectable;

  const flashHint = (text: string) => {
    setHint(text);
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(''), 3200);
  };

  const toggle = (id: string) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= maxSelectable) {
        flashHint(`已选满 ${maxSelectable} 项，请先取消勾选一项再选择其他分类`);
        return prev;
      }
      return [...prev, id];
    });
  };

  const canSave = selected.length === maxSelectable;

  return (
    <div
      className="fixed inset-0 z-[80] bg-stone-900/45 flex items-center justify-center p-3 sm:p-4"
      onClick={onCancel}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="bg-white rounded-2xl w-full max-w-[486px] modal-sheet-90 flex flex-col shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3 sm:pb-4 border-b border-stone-100 flex items-start justify-between gap-3 sm:gap-4">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-stone-800">设置展示分类</h2>
            <p className="mt-1 text-xs leading-relaxed text-stone-400">
              该事项有 {matter.categories.length} 个内容分类。选择 {maxSelectable} 项，分别展示在左、中、右三条时间轴上。
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 shrink-0"
            title="关闭"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-4 sm:px-6 py-4 sm:py-5 overflow-y-auto">
          <div className="space-y-2">
            {matter.categories.map((category) => {
              const style = catColor(category.color);
              const selectedIndex = selected.indexOf(category.id);
              const isSelected = selectedIndex >= 0;
              const disabled = !isSelected && full;
              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => toggle(category.id)}
                  className={`w-full flex items-center gap-2.5 h-12 px-3 rounded-xl border text-left transition-colors ${
                    isSelected
                      ? 'border-indigo-200 bg-indigo-50/60'
                      : disabled
                        ? 'border-stone-200 bg-white opacity-55 cursor-not-allowed'
                        : 'border-stone-200 bg-white hover:bg-stone-50'
                  }`}
                >
                  <span
                    className={`w-[18px] h-[18px] rounded-md border-[1.5px] flex items-center justify-center shrink-0 ${
                      isSelected
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'border-stone-300 bg-white text-transparent'
                    }`}
                  >
                    <Check size={12} />
                  </span>
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: style.dot }} />
                  <span className="text-sm font-medium text-stone-800 truncate">{category.name}</span>
                  <span className="text-xs text-stone-400 shrink-0">{counts.get(category.id) ?? 0} 页记录</span>
                  <span
                    className={`ml-auto shrink-0 text-[11.5px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${
                      isSelected
                        ? 'bg-indigo-100 text-indigo-700'
                        : 'bg-stone-100 text-stone-400 font-normal'
                    }`}
                  >
                    {isSelected ? `第 ${selectedIndex + 1} 栏` : disabled ? `未展示 · 已选满 ${maxSelectable} 项` : '未展示'}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex items-start gap-2 px-3 py-2.5 rounded-xl bg-indigo-50 text-xs leading-relaxed text-stone-600">
            <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />
            <span>
              {hint || (
                <>
                  已选 {selected.length} / {maxSelectable}。取消勾选任意一项后，才能勾选其他分类替换；未展示分类的记录仍会保留。三条时间轴的左右顺序，也可以在详情页栏头用拖拽（桌面）或左右按钮（手机）调整。
                </>
              )}
            </span>
          </div>
        </div>

        <div className="px-4 sm:px-6 py-3 sm:py-3.5 border-t border-stone-100 bg-stone-50/50 flex items-center justify-end gap-2 sm:gap-2.5">
          <span className="mr-auto text-[11.5px] text-stone-400 hidden sm:inline">仅影响本事项的详情页展示</span>
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 rounded-xl border border-stone-200 text-sm text-stone-600 hover:bg-stone-50 transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => onSave(selected)}
            disabled={!canSave}
            className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
};

export default LongTermCategoryPickerModal;
