import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle } from 'lucide-react';
import { isTopModalLayer, popModalLayer, pushModalLayer } from '../utils/modalStack';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message?: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  /** 确认按钮处于处理中（例如正在删除云端文件），期间禁用两个按钮 */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const LAYER_ID = 'confirm-dialog';

/**
 * 统一二次确认框。
 * 用于删除作品、台账、语录、心情日志等不可撤销操作——这些操作此前都是点一下立即生效，
 * 误触后无法恢复，是用户反馈里"点了就没了"的直接来源。
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmText = '确认删除',
  cancelText = '取消',
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    pushModalLayer(LAYER_ID);
    const timer = window.setTimeout(() => confirmRef.current?.focus(), 60);

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopModalLayer(LAYER_ID)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!busy) onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      popModalLayer(LAYER_ID);
    };
  }, [open, busy, onCancel]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] bg-black/45 flex items-center justify-center p-4"
          onClick={() => !busy && onCancel()}
        >
          <motion.div
            initial={{ scale: 0.94, y: 8 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.94, y: 8 }}
            transition={{ duration: 0.16 }}
            className="bg-white rounded-2xl w-full max-w-sm p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="alertdialog"
            aria-modal="true"
          >
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 shrink-0 w-9 h-9 rounded-full flex items-center justify-center ${
                  danger ? 'bg-red-50 text-red-500' : 'bg-indigo-50 text-indigo-500'
                }`}
              >
                <AlertTriangle size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold text-stone-800 leading-snug">{title}</h3>
                {message && (
                  <div className="mt-1.5 text-sm text-stone-500 leading-relaxed break-words">{message}</div>
                )}
              </div>
            </div>

            <div className="flex gap-2.5 mt-5">
              <button
                type="button"
                onClick={onCancel}
                disabled={busy}
                className="flex-1 py-2.5 rounded-xl border border-stone-200 text-stone-600 text-sm hover:bg-stone-50 disabled:opacity-50 transition-colors"
              >
                {cancelText}
              </button>
              <button
                ref={confirmRef}
                type="button"
                onClick={onConfirm}
                disabled={busy}
                className={`flex-1 py-2.5 rounded-xl text-white text-sm disabled:opacity-60 transition-colors ${
                  danger ? 'bg-red-500 hover:bg-red-600' : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {busy ? '处理中…' : confirmText}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
