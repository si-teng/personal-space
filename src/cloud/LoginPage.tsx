import React, { useEffect, useRef, useState } from 'react';
import { cloud } from './client';
import { useAuth } from './AuthProvider';
import { Smartphone, ShieldCheck, MessageCircle, Lock, KeyRound, ArrowLeft } from 'lucide-react';
import {
  applyNewPassword,
  MIN_PASSWORD_LENGTH,
  sendResetCode,
  toE164,
} from './passwordReset';

const PHONE_PATTERN = /^1\d{10}$/;

type LoginMode = 'otp' | 'password' | 'reset';

interface PendingOtp {
  phone: string;
  verificationId: string;
  isExistingUser: boolean;
}

export default function LoginPage(): JSX.Element {
  const { reload, errorMessage: bootstrapError, enterDemo } = useAuth();
  const [mode, setMode] = useState<LoginMode>('otp');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [wechatLoading, setWechatLoading] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [pendingIsNewUser, setPendingIsNewUser] = useState(false);
  const pendingOtp = useRef<PendingOtp | null>(null);

  // 「忘记密码 / 首次设置密码」：手机号验证码通道，与登录用的 OTP 分开，
  // 避免两个流程共用一个 verification_id。
  const [resetCode, setResetCode] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirm, setResetConfirm] = useState('');
  const [resetVerificationId, setResetVerificationId] = useState<string | null>(null);
  const [resetCountdown, setResetCountdown] = useState(0);
  const [resetSending, setResetSending] = useState(false);
  const resetPhone = useRef('');

  useEffect(() => {
    if (resetCountdown <= 0) return;
    const timer = window.setTimeout(() => setResetCountdown((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resetCountdown]);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setTimeout(() => setCountdown((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  useEffect(() => {
    if (bootstrapError) setErrorMessage(bootstrapError);
  }, [bootstrapError]);

  const switchMode = (next: LoginMode) => {
    setMode(next);
    setErrorMessage('');
    setPhoneError('');
    if (next === 'reset') {
      // 进入改密视图时清空上一轮的验证码与密码，避免误导。
      setResetCode('');
      setResetPassword('');
      setResetConfirm('');
      setResetVerificationId(null);
      setResetCountdown(0);
    }
  };

  const handlePhoneChange = (value: string) => {
    setPhone(value.replace(/\D/g, '').slice(0, 11));
    if (phoneError) setPhoneError('');
    if (errorMessage) setErrorMessage('');
  };

  const sendPhoneCode = async () => {
    if (!PHONE_PATTERN.test(phone)) {
      setPhoneError('请输入正确的 11 位手机号');
      return;
    }
    setPhoneError('');
    setErrorMessage('');
    setSending(true);
    try {
      const sent = await cloud.auth.sendOtp({ phone: toE164(phone) });
      if (sent.error) {
        setErrorMessage(sent.error.message);
        return;
      }
      pendingOtp.current = {
        phone,
        verificationId: sent.data.verificationId,
        isExistingUser: sent.data.isExistingUser,
      };
      setPendingIsNewUser(!sent.data.isExistingUser);
      setCountdown(60);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '验证码发送失败，请重试');
    } finally {
      setSending(false);
    }
  };

  const submitOtpLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    const pending = pendingOtp.current;
    if (!pending || pending.phone !== phone) {
      setErrorMessage('请先获取验证码');
      return;
    }
    if (code.trim().length === 0) {
      setErrorMessage('请输入收到的验证码');
      return;
    }
    if (newPassword && newPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(`密码至少 ${MIN_PASSWORD_LENGTH} 位`);
      return;
    }
    setErrorMessage('');
    setSubmitting(true);
    try {
      // password 只在注册路径生效（已存在用户会被服务端忽略），用于首次设置登录密码。
      const completed = await cloud.auth.verifyOtp({
        phone: toE164(pending.phone),
        verificationId: pending.verificationId,
        isExistingUser: pending.isExistingUser,
        token: code.trim(),
        ...(!pending.isExistingUser && newPassword ? { password: newPassword } : {}),
      });
      if (completed.error) {
        setErrorMessage(completed.error.message);
        return;
      }
      pendingOtp.current = null;
      reload();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '登录失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const submitPasswordLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!PHONE_PATTERN.test(phone)) {
      setPhoneError('请输入正确的 11 位手机号');
      return;
    }
    if (!password) {
      setErrorMessage('请输入登录密码');
      return;
    }
    setErrorMessage('');
    setSubmitting(true);
    try {
      const result = await cloud.auth.signInWithPassword({ phone: toE164(phone), password });
      if (result.error) {
        setErrorMessage(result.error.message);
        return;
      }
      reload();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '登录失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  /** 改密流程发码：走 PASSWORD_RESET 用途，未注册手机号会明确报错。 */
  const sendResetPhoneCode = async () => {
    if (!PHONE_PATTERN.test(phone)) {
      setPhoneError('请输入正确的 11 位手机号');
      return;
    }
    setPhoneError('');
    setErrorMessage('');
    setResetSending(true);
    try {
      const { ticket, error: sendError } = await sendResetCode(phone);
      if (sendError || !ticket) {
        setErrorMessage(sendError?.message || '验证码发送失败，请重试');
        return;
      }
      resetPhone.current = phone;
      setResetVerificationId(ticket.verificationId);
      setResetCountdown(60);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '验证码发送失败，请重试');
    } finally {
      setResetSending(false);
    }
  };

  /** 验证码 + 新密码：设置或重置密码，成功后直接用新密码登录。 */
  const submitReset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!PHONE_PATTERN.test(phone)) {
      setPhoneError('请输入正确的 11 位手机号');
      return;
    }
    if (!resetVerificationId || resetPhone.current !== phone) {
      setErrorMessage('请先获取验证码');
      return;
    }
    if (resetCode.trim().length === 0) {
      setErrorMessage('请输入收到的验证码');
      return;
    }
    if (resetPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(`密码至少 ${MIN_PASSWORD_LENGTH} 位`);
      return;
    }
    if (resetPassword !== resetConfirm) {
      setErrorMessage('两次输入的密码不一致');
      return;
    }
    setErrorMessage('');
    setSubmitting(true);
    try {
      const failure = await applyNewPassword({
        localPhone: phone,
        verificationId: resetVerificationId,
        code: resetCode,
        password: resetPassword,
      });
      if (failure) {
        setErrorMessage(failure.message);
        return;
      }
      // 密码写入后立刻用密码登录一次：既省一次输入，也顺带验证密码确实可用。
      const signedIn = await cloud.auth.signInWithPassword({
        phone: toE164(phone),
        password: resetPassword,
      });
      if (signedIn.error) {
        setMode('password');
        setPassword(resetPassword);
        setErrorMessage('密码已设置成功，请点「登录」用新密码进入。');
        return;
      }
      reload();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '设置密码失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const signInWithWechat = async () => {    setErrorMessage('');
    setWechatLoading(true);
    try {
      const { data, error } = await cloud.auth.signInWithOAuth({
        provider: 'wechat',
        // 回调直接落到当前应用页，避免经过根目录跳转丢失一次性的 code
        redirectTo: `${window.location.origin}${window.location.pathname}`,
      });
      if (error) {
        setErrorMessage(error.message);
        return;
      }
      if (data?.url) {
        window.location.assign(data.url);
      } else {
        setErrorMessage('未能获取微信授权地址，请改用手机号登录');
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '微信登录发起失败，请重试');
    } finally {
      setWechatLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-warm-white flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-indigo-50 mb-4">
            <ShieldCheck className="text-indigo-600" size={28} />
          </div>
          <h1 className="text-xl font-medium text-stone-800">个人空间</h1>
          <p className="text-sm text-stone-500 mt-1.5">登录后，你的资料会安全保存在云端</p>
        </div>

        <div className="bg-white rounded-2xl border border-stone-100 p-6">
          {mode === 'reset' ? (
            <div className="mb-4">
              <button
                type="button"
                onClick={() => switchMode('password')}
                className="flex items-center gap-1.5 text-xs text-stone-500 hover:text-stone-700 transition-colors"
              >
                <ArrowLeft size={14} />
                返回密码登录
              </button>
              <h2 className="text-sm font-medium text-stone-800 mt-3">设置或重置密码</h2>
              <p className="text-[11px] text-stone-400 mt-1 leading-relaxed">
                用手机验证码验证身份，适合忘记密码，或首次使用验证码登录、还没有密码的账号。
              </p>
            </div>
          ) : (
            <div className="flex gap-1 p-1 rounded-xl bg-stone-100 mb-5">
              <button
                type="button"
                onClick={() => switchMode('otp')}
                className={`flex-1 py-2 rounded-lg text-xs font-medium transition-colors ${
                  mode === 'otp' ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500'
                }`}
              >
                验证码登录
              </button>
              <button
                type="button"
                onClick={() => switchMode('password')}
                className={`flex-1 py-2 rounded-lg text-xs font-medium transition-colors ${
                  mode === 'password' ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500'
                }`}
              >
                密码登录
              </button>
            </div>
          )}

          {mode === 'otp' ? (
            <form onSubmit={submitOtpLogin} noValidate>
              <label className="block text-sm font-medium text-stone-700 mb-2">手机号</label>
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                <Smartphone size={16} className="text-stone-400 shrink-0" />
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => handlePhoneChange(e.target.value)}
                  placeholder="请输入 11 位手机号"
                  className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                />
              </div>
              {phoneError && <p className="text-xs text-red-500 mt-1.5">{phoneError}</p>}

              <label className="block text-sm font-medium text-stone-700 mb-2 mt-4">验证码</label>
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (errorMessage) setErrorMessage('');
                    }}
                    placeholder="6 位验证码"
                    className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={sendPhoneCode}
                  disabled={sending || countdown > 0}
                  className="px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {countdown > 0 ? `${countdown}s 后重发` : sending ? '发送中' : '获取验证码'}
                </button>
              </div>

              {pendingIsNewUser && (
                <>
                  <label className="block text-sm font-medium text-stone-700 mb-2 mt-4">
                    设置登录密码
                    <span className="ml-1 text-xs font-normal text-stone-400">选填，设置后可用密码登录</span>
                  </label>
                  <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                    <KeyRound size={16} className="text-stone-400 shrink-0" />
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder={`至少 ${MIN_PASSWORD_LENGTH} 位`}
                      className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                    />
                  </div>
                </>
              )}

              {errorMessage && (
                <div className="mt-4 px-3 py-2 rounded-lg bg-red-50 text-xs text-red-600 leading-relaxed">
                  {errorMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-5 py-3 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors"
              >
                {submitting ? '登录中…' : '登录 / 注册'}
              </button>
            </form>
          ) : mode === 'password' ? (
            <form onSubmit={submitPasswordLogin} noValidate>
              <label className="block text-sm font-medium text-stone-700 mb-2">手机号</label>
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                <Smartphone size={16} className="text-stone-400 shrink-0" />
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => handlePhoneChange(e.target.value)}
                  placeholder="请输入 11 位手机号"
                  className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                />
              </div>
              {phoneError && <p className="text-xs text-red-500 mt-1.5">{phoneError}</p>}

              <label className="block text-sm font-medium text-stone-700 mb-2 mt-4">登录密码</label>
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                <Lock size={16} className="text-stone-400 shrink-0" />
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="请输入登录密码"
                  className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                />
              </div>

              {errorMessage && (
                <div className="mt-4 px-3 py-2 rounded-lg bg-red-50 text-xs text-red-600 leading-relaxed">
                  {errorMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-5 py-3 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors"
              >
                {submitting ? '登录中…' : '登录'}
              </button>

              <button
                type="button"
                onClick={() => switchMode('reset')}
                className="w-full mt-3 text-[11px] text-indigo-600 hover:text-indigo-700 text-center transition-colors"
              >
                忘记密码，或还没有设置过密码？
              </button>
            </form>
          ) : (
            <form onSubmit={submitReset} noValidate>
              <label className="block text-sm font-medium text-stone-700 mb-2">手机号</label>
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                <Smartphone size={16} className="text-stone-400 shrink-0" />
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => handlePhoneChange(e.target.value)}
                  placeholder="请输入注册时使用的手机号"
                  className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                />
              </div>
              {phoneError && <p className="text-xs text-red-500 mt-1.5">{phoneError}</p>}

              <label className="block text-sm font-medium text-stone-700 mb-2 mt-4">验证码</label>
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={resetCode}
                    onChange={(e) => {
                      setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (errorMessage) setErrorMessage('');
                    }}
                    placeholder="6 位验证码"
                    className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={sendResetPhoneCode}
                  disabled={resetSending || resetCountdown > 0}
                  className="px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {resetCountdown > 0 ? `${resetCountdown}s 后重发` : resetSending ? '发送中' : '获取验证码'}
                </button>
              </div>

              <label className="block text-sm font-medium text-stone-700 mb-2 mt-4">新密码</label>
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-stone-200 focus-within:border-indigo-400 transition-colors">
                <Lock size={16} className="text-stone-400 shrink-0" />
                <input
                  type="password"
                  autoComplete="new-password"
                  value={resetPassword}
                  onChange={(e) => {
                    setResetPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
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
                  value={resetConfirm}
                  onChange={(e) => {
                    setResetConfirm(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="再输入一次"
                  className="flex-1 min-w-0 outline-none text-sm bg-transparent text-stone-800 placeholder:text-stone-400"
                />
              </div>

              {errorMessage && (
                <div className="mt-4 px-3 py-2 rounded-lg bg-red-50 text-xs text-red-600 leading-relaxed">
                  {errorMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-5 py-3 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors"
              >
                {submitting ? '正在设置…' : '设置密码并登录'}
              </button>

              <p className="text-[11px] text-stone-400 leading-relaxed mt-3 text-center">
                设置成功后可直接用手机号 + 密码登录
              </p>
            </form>
          )}

          <div className="flex items-center gap-3 my-5">
            <div className="flex-1 h-px bg-stone-100" />
            <span className="text-xs text-stone-400">或</span>
            <div className="flex-1 h-px bg-stone-100" />
          </div>

          <button
            type="button"
            onClick={signInWithWechat}
            disabled={wechatLoading}
            className="w-full py-3 rounded-xl border border-stone-200 text-sm font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
          >
            <MessageCircle size={16} className="text-green-600" />
            {wechatLoading ? '正在跳转…' : '微信扫码登录'}
          </button>

          <p className="text-[11px] text-stone-400 leading-relaxed mt-2 text-center">
            微信登录会创建独立账号，资料与手机号账号不互通
          </p>

          <div className="flex items-center gap-3 my-5">
            <div className="flex-1 h-px bg-stone-100" />
            <span className="text-xs text-stone-400">或者</span>
            <div className="flex-1 h-px bg-stone-100" />
          </div>

          <button
            type="button"
            onClick={enterDemo}
            className="w-full py-3 rounded-xl bg-stone-50 border border-stone-200 text-sm font-medium text-stone-600 hover:bg-stone-100 transition-colors flex items-center justify-center gap-2"
          >
            <KeyRound size={16} className="text-stone-500" />
            先不登录，体验一下
          </button>

          <p className="text-[11px] text-stone-400 leading-relaxed mt-2 text-center">
            体验模式使用示例数据，改动不会保存，刷新即还原
          </p>

          <p className="text-[11px] text-stone-400 leading-relaxed mt-5 text-center">
            未注册的手机号验证后将自动创建账号；登录状态会在本设备保留，便于长期使用
          </p>
        </div>

        <p className="text-center text-[11px] text-stone-400 mt-6 leading-relaxed">
          数据仅本人可见 · 由 WorkBuddy 云服务托管
        </p>
      </div>
    </div>
  );
}
