import React, { useEffect, useState } from 'react';
import { Check, Download, Upload, X } from 'lucide-react';
import {
  ALL_MODULE_IDS,
  BackupManifest,
  BackupModuleId,
  BACKUP_MODULES,
  getModuleDef,
} from '../utils/backupModules';
import type { ModuleConflictStrategy } from '../utils/dataImporter';

/** 导入计划：已读取的备份文件 + 包含的模块 + 每个模块的冲突策略。 */
export interface ImportPlanState {
  file: File;
  manifest: BackupManifest | null;
  modules: BackupModuleId[];
  /** 模块 → 冲突策略（导入弹窗内维护） */
  strategies?: Record<BackupModuleId, ModuleConflictStrategy>;
}

interface ExportModalProps {
  onClose: () => void;
  onConfirm: (moduleIds: BackupModuleId[] | 'all') => void | Promise<void>;
}

/** 导出模块选择弹窗：多选模块，或一键全选。 */
export function ExportModal({ onClose, onConfirm }: ExportModalProps): JSX.Element {
  const [selected, setSelected] = useState<Set<BackupModuleId>>(new Set(ALL_MODULE_IDS));
  const [busy, setBusy] = useState(false);

  const toggle = (id: BackupModuleId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = selected.size === ALL_MODULE_IDS.length;

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm(allSelected ? 'all' : ALL_MODULE_IDS.filter((id) => selected.has(id)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} ariaLabel="导出数据">
      <p className="text-[11px] font-semibold tracking-[0.18em] text-stone-400 uppercase mb-2 flex items-center gap-2">
        <span className="text-indigo-600"><Download size={13} /></span>
        Export · 导出
      </p>
      <h2 className="text-xl sm:text-2xl font-semibold text-stone-800 tracking-tight">导出数据</h2>
      <p className="mt-1.5 text-sm text-stone-500 leading-relaxed">
        选择要导出的模块。每个模块会连同其文字与图片一起打包，导出为一个 .zip 备份文件。
      </p>

      <div className="mt-5">
        <button
          type="button"
          onClick={() =>
            setSelected(allSelected ? new Set<BackupModuleId>() : new Set(ALL_MODULE_IDS))
          }
          className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
        >
          {allSelected ? '取消全选' : '全选'}
        </button>
      </div>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {BACKUP_MODULES.map((def) => {
          const checked = selected.has(def.id);
          return (
            <label
              key={def.id}
              className={`flex items-center gap-3 px-3.5 py-3 rounded-xl border cursor-pointer transition-colors ${
                checked ? 'border-indigo-300 bg-indigo-50/50' : 'border-stone-200 bg-white hover:bg-stone-50'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(def.id)}
                className="h-4 w-4 accent-indigo-600 shrink-0"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-stone-700">{def.label}</span>
                <span className="block text-[11px] text-stone-400 truncate">
                  含 {def.imagePrefixes.length > 0 ? '文字 + 图片' : '文字'}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <div className="mt-6 flex items-center gap-3">
        <span className="mr-auto text-[11.5px] text-stone-400 hidden sm:inline">
          已选 {selected.size}/{BACKUP_MODULES.length} 个模块
        </span>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="flex-1 sm:flex-none px-4 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-50"
        >
          取消
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={busy || selected.size === 0}
          className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-medium hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Download size={15} />
          {busy ? '导出中…' : '导出'}
        </button>
      </div>
    </ModalShell>
  );
}

interface ImportModalProps {
  plan: ImportPlanState;
  onClose: () => void;
  onConfirm: (plan: ImportPlanState) => void | Promise<void>;
}

/** 导入模块选择弹窗：勾选要导入的模块，并为每个模块选择覆盖/合并。 */
export function ImportModal({ plan, onClose, onConfirm }: ImportModalProps): JSX.Element {
  const [selected, setSelected] = useState<Set<BackupModuleId>>(new Set(plan.modules));
  const [strategies, setStrategies] = useState<Record<BackupModuleId, ModuleConflictStrategy>>(() => {
    const init = {} as Record<BackupModuleId, ModuleConflictStrategy>;
    for (const id of plan.modules) init[id] = 'merge';
    return init;
  });
  const [busy, setBusy] = useState(false);

  const toggle = (id: BackupModuleId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const setStrategy = (id: BackupModuleId, strategy: ModuleConflictStrategy) => {
    setStrategies((prev) => ({ ...prev, [id]: strategy }));
  };

  const allSelected = selected.size === plan.modules.length;

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm({ ...plan, modules: plan.modules.filter((id) => selected.has(id)), strategies });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} ariaLabel="导入数据">
      <p className="text-[11px] font-semibold tracking-[0.18em] text-stone-400 uppercase mb-2 flex items-center gap-2">
        <span className="text-indigo-600"><Upload size={13} /></span>
        Import · 导入
      </p>
      <h2 className="text-xl sm:text-2xl font-semibold text-stone-800 tracking-tight">导入数据</h2>
      <p className="mt-1.5 text-sm text-stone-500 leading-relaxed">
        备份文件包含 {plan.modules.length} 个模块。勾选要导入的模块，并为每个模块选择如何处理已有数据。
      </p>

      <div className="mt-5 flex items-center justify-between">
        <button
          type="button"
          onClick={() =>
            setSelected(allSelected ? new Set<BackupModuleId>() : new Set(plan.modules))
          }
          className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
        >
          {allSelected ? '取消全选' : '全选'}
        </button>
      </div>

      <div className="mt-3 space-y-2.5">
        {plan.modules.map((id) => {
          const def = getModuleDef(id);
          const checked = selected.has(id);
          const strategy = strategies[id] ?? 'merge';
          return (
            <div
              key={id}
              className={`rounded-xl border transition-colors ${
                checked ? 'border-indigo-200 bg-indigo-50/40' : 'border-stone-200 bg-white'
              }`}
            >
              <label className="flex items-center gap-3 px-3.5 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(id)}
                  className="h-4 w-4 accent-indigo-600 shrink-0"
                />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-stone-700">{def.label}</span>
                  <span className="block text-[11px] text-stone-400">
                    {def.imagePrefixes.length > 0 ? '文字 + 图片' : '文字'}
                  </span>
                </span>
              </label>
              {checked && (
                <div className="px-3.5 pb-3 flex items-center gap-2">
                  <span className="text-[11px] text-stone-400 shrink-0">冲突处理：</span>
                  <div className="flex bg-stone-100 rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => setStrategy(id, 'overwrite')}
                      className={`px-3 py-1.5 text-xs rounded-md transition-colors ${
                        strategy === 'overwrite'
                          ? 'bg-white text-indigo-600 shadow-sm font-medium'
                          : 'text-stone-500 hover:text-stone-700'
                      }`}
                    >
                      覆盖
                    </button>
                    <button
                      type="button"
                      onClick={() => setStrategy(id, 'merge')}
                      className={`px-3 py-1.5 text-xs rounded-md transition-colors ${
                        strategy === 'merge'
                          ? 'bg-white text-indigo-600 shadow-sm font-medium'
                          : 'text-stone-500 hover:text-stone-700'
                      }`}
                    >
                      合并
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex items-center gap-3">
        <span className="mr-auto text-[11.5px] text-stone-400 hidden sm:inline">
          已选 {selected.size}/{plan.modules.length} 个模块
        </span>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="flex-1 sm:flex-none px-4 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-50"
        >
          取消
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={busy || selected.size === 0}
          className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-medium hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Check size={15} />
          {busy ? '导入中…' : '导入'}
        </button>
      </div>
    </ModalShell>
  );
}

/** 弹窗外壳：统一遮罩、外壳、关闭按钮与 Esc 关闭；标题与内容由 children 提供。 */
function ModalShell({
  onClose,
  ariaLabel,
  children,
}: {
  onClose: () => void;
  ariaLabel: string;
  children: React.ReactNode;
}): JSX.Element {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[140] bg-black/50 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-[560px] modal-sheet-92 overflow-y-auto rounded-2xl border border-stone-200 bg-warm-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
      >
        <div className="relative px-4 sm:px-6 pt-5 sm:pt-6 pb-5 sm:pb-6">
          <button
            type="button"
            onClick={onClose}
            className="absolute top-4 right-4 p-2 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors"
            aria-label="关闭"
          >
            <X size={20} />
          </button>
          {children}
        </div>
      </div>
    </div>
  );
}
