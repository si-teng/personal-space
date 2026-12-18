import React, { useEffect, useState } from 'react';
import { KeyRound, Loader2, Lock, ShieldCheck, X } from 'lucide-react';
import { applyNewPassword, maskPhone, MIN_PASSWORD_LENGTH, sendResetCode } from './passwordReset';

/**
 * 应用内「修改登录密码」弹窗。
 *
 * 走手机验证码，因此对「从未设置过密码」的账号同样适用（无需旧密码）。
 * 手机号取自当前账号，只读展示；微信账号没有手机号时明确禁用。
 */

interface PasswordModalProps {
  open: boolean;
  onClose: () => void;
  /** 当前账号的 11 位本地手机号，空字符串表示账号未绑定手机号 */
  localPhone: string;
}

export function PasswordModal({ open, onClose, localPhone }: PasswordModalProps): JSX.Element | null {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [verificationId, setVerificationId] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!open) {
      setCode('');
      setPassword('');
      setConfirm('');
      setVerificationId(null);
      setCountdown(0);
      setError(null);
      setDone(false);
      setSending(false);
      setSubmitting(false);
    }
  }, [open]);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setTimeout(() => setCountdown((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  if (!open) return null;

  const sendCode = async () => {
    if (!localPhone) return;
    setSending(true);
    setError(null);
    const { ticket, error: sendError } = await sendResetCode(localPhone);
    setSending(false);
    if (sendError || !ticket) {
      setError(sendError?.message || '验证码发送失败，请重试');
      return;
    }
    setVerificationId(ticket.verificationId);
    setCountdown(60);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!verificationId) {
      setError('请先获取验证码');
      return;
    }
    if (code.trim().length === 0) {
      setError('请输入收到的验证码');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`密码至少 ${MIN_PASSWORD_LENGTH} 位`);
      return;
    }
    if (password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    setError(null);
    setSubmitting(true);
    const failure = await applyNewPassword({
      localPhone,
      verificationId,
      code,
      password,
    });
    setSubmitting(false);
    if (failure) {
      setError(failure.message);
      return;
    }
    setDone(true);
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/40 flex items-center justify-center px-3 sm:px-4" onClick={onClose}>
      <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto bg-white rounded-2xl p-4 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-2">
            <KeyRound size={18} className="text-indigo-600" />
            <h3 className="text-base font-medium text-stone-800">{done ? '密码已更新' : '修改登录密码'}</h3>
          </div>
          <button onClick={onClose} className="p-1 text-stone-400 hover:text-stone-600">
            <X size={18} />
          </button>
        </div>

        {!localPhone ? (
          <p className="text-xs text-stone-500 leading-relaxed">
            当前账号通过微信登录，没有绑定手机号，暂时无法设置密码。可以继续使用微信扫码登录。
          </p>
        ) : done ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2 px-3 py-3 rounded-xl bg-emerald-50 border border-emerald-100">
              <ShieldCheck size={16} className="text-emerald-600 mt-0.5 shrink-0" />
              <p className="text-xs text-emerald-800 leading-relaxed">
                新密码已生效。下次登录可选择「密码登录」，用手机号和这串密码进入。
              </p>
            </div>
            <button
              onClick={onClose}
              className="w-full py-3 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 transition-colors"
            >
              知道了
            </button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate>
            <p className="text-xs text-stone-500 leading-relaxed mb-4">
              验证码会发送到 <span className="font-medium text-stone-700">{maskPhone(localPhone)}</span>，
              验证通过即可设置新密码。忘记密码时也可用同样方式重置。
            </p>

            <label className="block text-sm font-medium text-stone-700 mb-2">验证码</label>
            <div className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (error) setError(null);
                  }}
                  placeholder="6 位验证码"
                  className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                />
              </div>
              <button
                type="button"
                onClick={sendCode}
                disabled={sending || countdown > 0}
                className="px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {countdown > 0 ? `${countdown}s 后重发` : sending ? '发送中' : '获取验证码'}
              </button>
            </div>

            <label className="block text-sm font-medium text-stone-700 mb-2 mt-4">新密码</label>
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
              <Lock size={16} className="text-stone-400 shrink-0" />
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={`至少 ${MIN_PASSWORD_LENGTH} 位`}
                className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
              />
            </div>

            <label className="block text-sm font-medium text-stone-700 mb-2 mt-4">确认新密码</label>
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
              <Lock size={16} className="text-stone-400 shrink-0" />
              <input
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => {
                  setConfirm(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="再输入一次"
                className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
              />
            </div>

            {error && (
              <div className="mt-4 px-3 py-2 rounded-lg bg-red-50 text-xs text-red-600 leading-relaxed">{error}</div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full mt-5 py-3 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              {submitting ? '正在保存…' : '确认修改'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
