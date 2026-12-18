import React, { useState } from 'react';
import { Link2, Loader2, X, Copy, Check } from 'lucide-react';
import { createLinkCode, claimLinkCode } from './accountLinking';

/**
 * 账号绑定的两块 UI：
 * - BindingModal：主账号（手机号登录）里生成 6 位绑定码；
 * - LinkCodeBanner：新账号（微信登录）里输入绑定码，接入已有数据。
 */

interface BindingModalProps {
  open: boolean;
  onClose: () => void;
}

export function BindingModal({ open, onClose }: BindingModalProps): JSX.Element | null {
  const [code, setCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const generate = async () => {
    setLoading(true);
    setError(null);
    const result = await createLinkCode();
    setLoading(false);
    if (result.error || !result.code) {
      setError(result.error || '未获取到绑定码，请重试');
      return;
    }
    setCode(result.code);
  };

  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/40 flex items-center justify-center px-3 sm:px-4" onClick={onClose}>
      <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto bg-white rounded-2xl p-4 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-2">
            <Link2 size={18} className="text-indigo-600" />
            <h3 className="text-base font-medium text-stone-800">绑定微信登录</h3>
          </div>
          <button onClick={onClose} className="p-1 text-stone-400 hover:text-stone-600">
            <X size={18} />
          </button>
        </div>

        {code ? (
          <>
            <p className="text-xs text-stone-500 leading-relaxed mb-4">
              在微信扫码登录后的页面输入这个码，该微信账号就会接入你现在的数据。绑定码 10 分钟内有效，仅能使用一次。
            </p>
            <div className="flex items-center justify-between gap-3 px-4 py-4 rounded-xl bg-indigo-50 border border-indigo-100">
              <span className="text-2xl font-semibold tracking-[0.3em] text-indigo-700 tabular-nums">{code}</span>
              <button onClick={copy} className="p-2 rounded-lg text-indigo-600 hover:bg-indigo-100" title="复制">
                {copied ? <Check size={16} /> : <Copy size={16} />}
              </button>
            </div>
            <button
              onClick={generate}
              className="w-full mt-3 py-2 text-xs text-stone-500 hover:text-stone-700"
            >
              重新生成
            </button>
          </>
        ) : (
          <>
            <p className="text-xs text-stone-500 leading-relaxed mb-4">
              生成一个绑定码，然后用微信扫码登录并在新页面输入它，两个账号就会共用同一份资料。微信登录本身仍会新建账号，但数据会归到当前账号名下。
            </p>
            {error && <p className="text-xs text-red-500 mb-3">{error}</p>}
            <button
              onClick={generate}
              disabled={loading}
              className="w-full py-3 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />}
              {loading ? '正在生成…' : '生成绑定码'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** 新账号提示条：当前账号下没有任何记录时，引导用绑定码接入已有数据。 */
export function LinkCodeBanner(): JSX.Element | null {
  const [expanded, setExpanded] = useState(false);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (code.length !== 6) {
      setError('请输入 6 位绑定码');
      return;
    }
    setLoading(true);
    setError(null);
    const result = await claimLinkCode(code);
    setLoading(false);
    if (!result.ok) {
      setError(result.error || '绑定失败，请检查绑定码');
      return;
    }
    window.location.reload();
  };

  return (
    <div className="bg-sky-50 border-b border-sky-100">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2">
        {expanded ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-sky-900 shrink-0">输入绑定码：</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              placeholder="6 位数字"
              className="w-28 px-2.5 py-1.5 rounded-lg border border-sky-200 text-sm tracking-[0.2em] text-stone-800 outline-none focus:border-sky-400 bg-white"
            />
            <button
              onClick={submit}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-medium hover:bg-sky-700 disabled:opacity-60 flex items-center gap-1.5"
            >
              {loading && <Loader2 size={12} className="animate-spin" />}
              接入
            </button>
            <button onClick={() => { setExpanded(false); setError(null); }} className="text-xs text-sky-700 underline underline-offset-2">
              稍后
            </button>
            {error && <span className="text-xs text-red-500">{error}</span>}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] sm:text-xs text-sky-900">
              当前账号还没有任何记录。如果手机号账号里已有数据，可用绑定码接入。
            </span>
            <button
              onClick={() => setExpanded(true)}
              className="shrink-0 text-[11px] sm:text-xs font-medium text-sky-700 underline underline-offset-2 hover:text-sky-900"
            >
              输入绑定码
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
