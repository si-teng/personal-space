import React, { useState, useRef, useCallback, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, ZoomIn, ZoomOut, RotateCcw, Download } from 'lucide-react';
import { isTopModalLayer, popModalLayer, pushModalLayer } from '../utils/modalStack';

const LAYER_ID = 'image-viewer';
/** 滚轮缩放灵敏度：每像素滚动量对应的线性缩放增量（100px ≈ 2.5%，为旧版 1.1/格 的四分之一） */
const WHEEL_ZOOM_SENSITIVITY = 0.00025;

interface ImageViewerProps {
  images: string[];
  initialIndex?: number;
  isOpen: boolean;
  onClose: () => void;
}

export const ImageViewer: React.FC<ImageViewerProps> = ({
  images,
  initialIndex = 0,
  isOpen,
  onClose,
}) => {
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // 触控手势：多指捏合缩放、单指平移、左右滑动切换、下滑关闭、双击放大
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ distance: number; scale: number } | null>(null);
  const singleRef = useRef<{ x: number; y: number; moved: boolean; startTime: number } | null>(null);
  const dragStartRef = useRef({ x: 0, y: 0 });
  const lastTapRef = useRef({ time: 0, x: 0, y: 0 });
  const suppressTapRef = useRef(false);
  const scaleRef = useRef(scale);
  const positionRef = useRef(position);
  scaleRef.current = scale;
  positionRef.current = position;

  useEffect(() => {
    if (isOpen) {
      setCurrentIndex(initialIndex);
      resetView();
      pushModalLayer(LAYER_ID);
    }
    return () => popModalLayer(LAYER_ID);
  }, [isOpen, initialIndex]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 只有预览层在最上面时才响应键盘：否则在确认框里按 Esc 会把预览和详情一起关掉
      if (!isOpen || !isTopModalLayer(LAYER_ID)) return;
      switch (e.key) {
        case 'Escape':
          onClose();
          break;
        case 'ArrowLeft':
          prevImage();
          break;
        case 'ArrowRight':
          nextImage();
          break;
        case '+':
        case '=':
          zoomIn();
          break;
        case '-':
          zoomOut();
          break;
        case '0':
          resetView();
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, currentIndex]);

  const resetView = () => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  const zoomIn = () => {
    setScale(prev => Math.min(prev * 1.25, 5));
  };

  const zoomOut = () => {
    setScale(prev => {
      const newScale = Math.max(prev / 1.25, 0.5);
      if (newScale === 1) {
        setPosition({ x: 0, y: 0 });
      }
      return newScale;
    });
  };

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    // 统一换算成像素：滚轮模式（deltaMode=1）每格约 3 行 × 16px，翻页模式（2）按 100px 计
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
    const deltaY = e.deltaY * unit;
    // 按滚动距离线性缩放（不用指数）：一格标准滚轮（约 100px）≈ 变化 2.5 个百分点，
    // 向上滚动放大、向下滚动缩小，滚动量与缩放变化严格成正比。
    const deltaScale = -deltaY * WHEEL_ZOOM_SENSITIVITY;
    const nextScale = Math.min(Math.max(scale + deltaScale, 0.5), 5);
    setScale(nextScale);
    // 回到接近 100% 时顺带复位平移，避免图已归位但仍停在偏移位置
    if (Math.abs(nextScale - 1) < 0.01) {
      setPosition({ x: 0, y: 0 });
    }
  }, [scale]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 顶部工具栏在容器外；这里仍兜底避免从按钮上开始拖拽
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 部分旧浏览器不支持 pointer capture，忽略即可
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values());
      pinchRef.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        scale: scaleRef.current,
      };
      singleRef.current = null;
      suppressTapRef.current = true;
      setIsDragging(false);
      return;
    }

    if (pointersRef.current.size === 1) {
      suppressTapRef.current = false;
      singleRef.current = {
        x: e.clientX,
        y: e.clientY,
        moved: false,
        startTime: Date.now(),
      };
      if (scaleRef.current > 1) {
        setIsDragging(true);
        dragStartRef.current = {
          x: e.clientX - positionRef.current.x,
          y: e.clientY - positionRef.current.y,
        };
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pointer = pointersRef.current.get(e.pointerId);
    if (!pointer) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [a, b] = Array.from(pointersRef.current.values());
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchRef.current.distance > 0) {
        const nextScale = Math.min(5, Math.max(0.5, (pinchRef.current.scale * distance) / pinchRef.current.distance));
        setScale(nextScale);
        if (nextScale <= 1.01) setPosition({ x: 0, y: 0 });
      }
      return;
    }

    if (pointersRef.current.size === 1) {
      const single = singleRef.current;
      if (!single) return;
      const dx = e.clientX - single.x;
      const dy = e.clientY - single.y;
      if (Math.hypot(dx, dy) > 6) single.moved = true;
      if (scaleRef.current > 1) {
        setPosition({
          x: e.clientX - dragStartRef.current.x,
          y: e.clientY - dragStartRef.current.y,
        });
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (pointersRef.current.size < 2) pinchRef.current = null;

    if (pointersRef.current.size === 0) {
      setIsDragging(false);
      const single = singleRef.current;
      singleRef.current = null;
      const wasSuppressed = suppressTapRef.current;
      suppressTapRef.current = false;
      if (!single || wasSuppressed) return;

      if (e.type === 'pointercancel') return;

      const dx = e.clientX - single.x;
      const dy = e.clientY - single.y;
      const duration = Date.now() - single.startTime;

      if (e.pointerType !== 'mouse') {
        // 未放大时：左右滑动切换图片，向下滑动关闭预览
        if (scaleRef.current <= 1.01 && single.moved) {
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            if (dx < 0) nextImage();
            else prevImage();
            lastTapRef.current = { time: 0, x: 0, y: 0 };
            return;
          }
          if (dy > 80 && Math.abs(dy) > Math.abs(dx) * 1.2) {
            onClose();
            return;
          }
        }
        // 轻点两下：在 1× 与 2× 之间切换
        if (!single.moved && duration < 300) {
          const now = Date.now();
          const last = lastTapRef.current;
          if (now - last.time < 320 && Math.abs(e.clientX - last.x) < 32 && Math.abs(e.clientY - last.y) < 32) {
            if (scaleRef.current > 1.01) {
              resetView();
            } else {
              setScale(2);
              setPosition({ x: 0, y: 0 });
            }
            lastTapRef.current = { time: 0, x: 0, y: 0 };
          } else {
            lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
          }
        }
      }
    }
  };

  const handleDoubleClick = () => {
    if (scale > 1) {
      resetView();
    } else {
      setScale(2);
    }
  };

  const prevImage = () => {
    setCurrentIndex(prev => {
      const newIndex = prev === 0 ? images.length - 1 : prev - 1;
      resetView();
      return newIndex;
    });
  };

  const nextImage = () => {
    setCurrentIndex(prev => {
      const newIndex = prev === images.length - 1 ? 0 : prev + 1;
      resetView();
      return newIndex;
    });
  };

  const handleDownload = async () => {
    const imageUrl = images[currentIndex];
    try {
      const response = await fetch(imageUrl);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `image_${currentIndex + 1}.jpg`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Download failed:', error);
    }
  };

  if (!isOpen || images.length === 0) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="viewer-dark fixed inset-0 z-50 bg-stone-900/95 backdrop-blur-sm"
          onClick={onClose}
        >
          <div className="absolute inset-0 flex flex-col">
            {/* 顶部工具栏阻止冒泡：否则点击缩放/重置会冒泡到外层遮罩把查看器关掉 */}
            <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-2.5 sm:py-4 bg-stone-900/50" onClick={(e) => e.stopPropagation()}>
              <div className="text-stone-200 text-xs sm:text-sm whitespace-nowrap tabular-nums">
                {currentIndex + 1} / {images.length}
              </div>
              <div className="flex items-center gap-0.5 sm:gap-2">
                <button
                  onClick={zoomOut}
                  className="p-1.5 sm:p-2 rounded-lg bg-stone-800/50 text-stone-300 hover:bg-stone-700/50 transition-colors"
                  title="缩小"
                  aria-label="缩小"
                >
                  <ZoomOut size={19} />
                </button>
                <span className="px-1 sm:px-3 py-1 text-xs sm:text-sm text-stone-400 min-w-[42px] sm:min-w-[60px] text-center tabular-nums">
                  {Math.round(scale * 100)}%
                </span>
                <button
                  onClick={zoomIn}
                  className="p-1.5 sm:p-2 rounded-lg bg-stone-800/50 text-stone-300 hover:bg-stone-700/50 transition-colors"
                  title="放大"
                  aria-label="放大"
                >
                  <ZoomIn size={19} />
                </button>
                <button
                  onClick={resetView}
                  className="p-1.5 sm:p-2 rounded-lg bg-stone-800/50 text-stone-300 hover:bg-stone-700/50 transition-colors"
                  title="重置"
                  aria-label="重置缩放"
                >
                  <RotateCcw size={19} />
                </button>
                <button
                  onClick={handleDownload}
                  className="p-1.5 sm:p-2 rounded-lg bg-stone-800/50 text-stone-300 hover:bg-stone-700/50 transition-colors"
                  title="下载"
                  aria-label="下载原图"
                >
                  <Download size={19} />
                </button>
                <div className="w-px h-6 bg-stone-700 mx-0.5 sm:mx-2" />
                <button
                  onClick={onClose}
                  className="p-1.5 sm:p-2 rounded-lg bg-stone-800/50 text-stone-300 hover:bg-stone-700/50 transition-colors"
                  title="关闭 (Esc)"
                  aria-label="关闭图片预览"
                >
                  <X size={19} />
                </button>
              </div>
            </div>

            <div
              ref={containerRef}
              className="flex-1 relative overflow-hidden cursor-grab active:cursor-grabbing select-none"
              style={{ touchAction: 'none' }}
              onWheel={handleWheel}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onDoubleClick={handleDoubleClick}
              onClick={e => e.stopPropagation()}
            >
              <motion.img
                key={currentIndex}
                src={images[currentIndex]}
                alt={`图片 ${currentIndex + 1}`}
                className="absolute top-1/2 left-1/2 max-w-full max-h-full object-contain"
                style={{
                  transform: `translate(-50%, -50%) translate(${position.x}px, ${position.y}px) scale(${scale})`,
                  transition: isDragging ? 'none' : 'transform 0.2s ease-out',
                }}
                draggable={false}
              />

              {images.length > 1 && (
                <>
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      prevImage();
                    }}
                    className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 p-2.5 sm:p-3 rounded-full bg-stone-800/70 text-stone-200 hover:bg-stone-700/70 transition-colors"
                    aria-label="上一张"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M15 18l-6-6 6-6" />
                    </svg>
                  </button>
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      nextImage();
                    }}
                    className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 p-2.5 sm:p-3 rounded-full bg-stone-800/70 text-stone-200 hover:bg-stone-700/70 transition-colors"
                    aria-label="下一张"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M9 18l6-6-6-6" />
                    </svg>
                  </button>
                </>
              )}
            </div>

            {images.length > 1 && (
              <div className="px-3 sm:px-6 py-3 sm:py-4 bg-stone-900/50" onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-center items-center gap-2">
                  {images.map((_, index) => (
                    <button
                      key={index}
                      onClick={() => {
                        setCurrentIndex(index);
                        resetView();
                      }}
                      aria-label={`查看第 ${index + 1} 张`}
                      className={`w-2 h-2 rounded-full transition-colors ${
                        index === currentIndex ? 'bg-indigo-400' : 'bg-stone-600 hover:bg-stone-500'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
