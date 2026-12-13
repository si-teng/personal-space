import React from 'react';
import { ImagePlus } from 'lucide-react';

interface ImagePlaceholderProps {
  /** 点击后的动作；不传则只是静态占位 */
  onClick?: () => void;
  /** card 用于列表卡片封面位，detail 用于详情页大图位 */
  variant?: 'card' | 'detail';
  label?: string;
  hint?: string;
  className?: string;
}

/**
 * 「待上传」占位图。
 * 一条记录把照片全部删干净后，封面位此前会渲染成空白灰块或破图（src 为 undefined），
 * 看起来像功能坏了。这里统一成一个明确的占位提示，并保留点击上传入口。
 */
export const ImagePlaceholder: React.FC<ImagePlaceholderProps> = ({
  onClick,
  variant = 'card',
  label = '暂无照片',
  hint = '点击添加',
  className = '',
}) => {
  const interactive = typeof onClick === 'function';

  return (
    <div
      onClick={interactive ? (e) => { e.stopPropagation(); onClick(); } : undefined}
      className={`w-full h-full flex flex-col items-center justify-center gap-2 bg-stone-50 text-stone-400 select-none ${
        interactive ? 'cursor-pointer hover:bg-stone-100 transition-colors' : ''
      } ${className}`}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onKeyDown={interactive ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.(); } } : undefined}
    >
      <div
        className={`rounded-2xl border-2 border-dashed border-stone-300 flex items-center justify-center ${
          variant === 'detail' ? 'w-16 h-16' : 'w-12 h-12'
        }`}
      >
        <ImagePlus size={variant === 'detail' ? 26 : 20} className="text-stone-400" strokeWidth={1.6} />
      </div>
      <div className="text-center px-3">
        <p className={`${variant === 'detail' ? 'text-sm' : 'text-xs'} font-medium text-stone-500`}>{label}</p>
        {interactive && (
          <p className={`${variant === 'detail' ? 'text-xs' : 'text-[11px]'} text-stone-400 mt-0.5`}>{hint}</p>
        )}
      </div>
    </div>
  );
};
