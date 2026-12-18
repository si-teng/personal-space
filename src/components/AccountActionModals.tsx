import React, { useEffect, useState } from 'react';
import { Loader2, ShieldAlert, Trash2, X } from 'lucide-react';
import {
  ALL_MODULE_IDS,
  BackupModuleId,
  BACKUP_MODULES,
} from '../utils/backupModules';
import {
  sendVerificationCode,
  verifyCode,
} from '../cloud/accountVerification';

/**
 * 账号敏感操作弹窗（清空数据）。
 *
 * 要求「手机验证码二次认证」，共用同一套发码/验码 UI 与逻辑。
 */

/** 手机验证码二次认证区（发码 + 输入 + 倒计时）。 */
function VerificationStep({
  localPhone,
  busy,
  error,
  onSendCode,
  onVerify,
}: {
  localPhone: string;
  busy: boolean;
  error: string | null;
  onSendCode: () => Promise<boolean>;
  onVerify: (code: string) => void;
}): JSX.Element {
  const [code, setCode] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const hasPhone = /^1\d{10}$/.test(localPhone);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setTimeout(() => setCountdown((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  const send = async () => {
    // 防抖：连点或倒计时期间不重复发码；发送失败不进入倒计时，允许立即重试
    if (sending || countdown > 0 || busy || !hasPhone) return;
    setSending(true);
    try {
      const ok = await onSendCode();
      if (ok) setCountdown(60);
    } finally {
      setSending(false);
    }
  };

  if (!hasPhone) {
    return (
      <div className="px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-100 text-xs text-amber-700 leading-relaxed">
        当前账号未绑定手机号，无法通过短信验证码确认身份。请先绑定手机号后再执行该操作。
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="block text-xs font-medium text-stone-500">
        短信验证码 <span className="text-rose-500">*</span>
      </label>
      <p className="text-[11px] text-stone-400 leading-relaxed">
        验证码将发送到 <span className="font-medium text-stone-600">{localPhone}</span>，用于确认是本人操作。
      </p>
      <div className="flex items-center gap-2">
        <div className="flex-1 flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="6 位验证码"
            className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
          />
        </div>
        <button
          type="button"
          onClick={send}
          disabled={sending || countdown > 0 || busy}
          className="px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {countdown > 0 ? `${countdown}s 后重发` : sending ? '发送中' : '获取验证码'}
        </button>
      </div>
      {error && (
        <div className="px-3 py-2 rounded-lg bg-red-50 text-xs text-red-600 leading-relaxed">{error}</div>
      )}
      <button
        type="button"
        onClick={() => onVerify(code)}
        disabled={busy || code.trim().length !== 6}
        className="w-full mt-1 py-2.5 rounded-xl text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {busy && <Loader2 size={15} className="animate-spin" />}
        {busy ? '处理中…' : '验证并继续'}
      </button>
    </div>
  );
}

/** 清空数据弹窗：多选模块 + 验证码。 */
export function ClearDataModal({
  localPhone,
  onClose,
  onConfirm,
}: {
  localPhone: string;
  onClose: () => void;
  onConfirm: (moduleIds: BackupModuleId[] | 'all') => Promise<void>;
}): JSX.Element {
  const [selected, setSelected] = useState<Set<BackupModuleId>>(new Set(ALL_MODULE_IDS));
  const [verificationId, setVerificationId] = useState<string | null>(null);
  const [step, setStep] = useState<'select' | 'verify'>('select');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: BackupModuleId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const allSelected = selected.size === ALL_MODULE_IDS.length;

  const handleSendCode = async (): Promise<boolean> => {
    setError(null);
    try {
      const { ticket, error: sendError } = await sendVerificationCode(localPhone);
      if (sendError || !ticket) {
        setError(sendError?.message || '验证码发送失败，请重试');
        return false;
      }
      setVerificationId(ticket.verificationId);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证码发送失败，请重试');
      return false;
    }
  };

  const handleVerify = async (code: string) => {
    if (busy) return;
    if (!verificationId) {
      setError('请先获取验证码');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { token, error: verifyError } = await verifyCode(verificationId, code);
      if (verifyError || !token) {
        setError(verifyError?.message || '验证码校验失败');
        return;
      }
      // 二次认证通过，执行清空；失败时保留弹窗并把错误显示出来，便于重试
      await onConfirm(allSelected ? 'all' : ALL_MODULE_IDS.filter((id) => selected.has(id)));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '清空数据失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  const handleClose = () => {
    if (!busy) onClose();
  };

  return (
    <ModalShell onClose={handleClose} ariaLabel="清空数据">
      <p className="text-[11px] font-semibold tracking-[0.18em] text-stone-400 uppercase mb-2 flex items-center gap-2">
        <span className="text-rose-500"><Trash2 size={13} /></span>
        Danger · 清空数据
      </p>
      <h2 className="text-xl sm:text-2xl font-semibold text-stone-800 tracking-tight">清空数据</h2>
      <p className="mt-1.5 text-sm text-stone-500 leading-relaxed">
        选择要清空的模块，其文字与图片数据都会被永久删除，不可恢复。
      </p>

      {step === 'select' ? (
        <>
          <div className="mt-5 flex items-center justify-between">
            <span className="text-xs text-stone-400">选择要清空的模块</span>
            <button
              type="button"
              onClick={() => setSelected(allSelected ? new Set<BackupModuleId>() : new Set(ALL_MODULE_IDS))}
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
                    checked ? 'border-rose-300 bg-rose-50/50' : 'border-stone-200 bg-white hover:bg-stone-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(def.id)}
                    className="h-4 w-4 accent-rose-600 shrink-0"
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
              onClick={handleClose}
              disabled={busy}
              className="flex-1 sm:flex-none px-4 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => setStep('verify')}
              disabled={selected.size === 0}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-rose-600 text-white rounded-xl text-sm font-medium hover:bg-rose-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ShieldAlert size={15} />
              下一步
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="mt-5 rounded-xl border border-rose-100 bg-rose-50/50 px-3.5 py-3 text-xs text-rose-700 leading-relaxed">
            即将清空 <span className="font-semibold">{selected.size}</span> 个模块的数据，该操作无法撤销。
            请输入短信验证码确认。
          </div>
          <div className="mt-4">
            <VerificationStep
              localPhone={localPhone}
              busy={busy}
              error={error}
              onSendCode={handleSendCode}
              onVerify={handleVerify}
            />
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStep('select')}
              disabled={busy}
              className="flex-1 sm:flex-none px-4 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-50"
            >
              返回
            </button>
          </div>
        </>
      )}
    </ModalShell>
  );
}

/** 弹窗外壳：统一遮罩、关闭按钮与 Esc 关闭。 */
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
