import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { cloud } from './client';
import { demoRecords } from './demoData';
import { storage } from '../utils/storage';

export type AppStatus = 'initializing' | 'signed-out' | 'loading-data' | 'ready' | 'error';

export interface CurrentUser {
  id: string;
  name?: string;
  avatarUrl?: string;
  phone?: string;
  email?: string;
}

interface AuthContextValue {
  status: AppStatus;
  user: CurrentUser | null;
  demoMode: boolean;
  errorMessage: string | null;
  noticeMessage: string | null;
  enterDemo: () => void;
  signOut: () => Promise<void>;
  reload: () => void;
  clearNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const CALLBACK_PARAMS = ['code', 'state', 'provider'];

/** 在路由守卫之前处理第三方登录回调，避免消费掉一次性 code。 */
async function processOAuthCallback(): Promise<{ handled: boolean; error?: string }> {
  const url = new URL(window.location.href);
  const hasCallback = url.searchParams.has('code') || url.searchParams.has('error');
  if (!hasCallback) return { handled: false };

  // Relay 的微信回调不带 provider（只有 workbuddy 会带），因此不能强制要求该参数，
  // 否则会把正常的微信回调误判成「缺少登录方式」。provider_id=custom-oauth 是
  // 已下线的 Google 存量路径，按 WorkBuddy 分支处理。
  const providerParam = url.searchParams.get('provider');
  const legacyCustomOAuth = url.searchParams.get('provider_id') === 'custom-oauth';
  const provider: 'workbuddy' | 'wechat' =
    providerParam === 'wechat' || providerParam === 'workbuddy'
      ? providerParam
      : legacyCustomOAuth
        ? 'workbuddy'
        : 'wechat';

  const handler =
    provider === 'workbuddy' ? cloud.auth.handleWorkBuddyCallback : cloud.auth.handleWechatWebCallback;
  if (typeof handler !== 'function') {
    return { handled: true, error: '暂时无法使用此方式登录，请稍后重试。' };
  }

  const { data: session, error } = await handler.call(cloud.auth);
  if (error) return { handled: true, error: error.message };
  if (session) {
    for (const key of CALLBACK_PARAMS) url.searchParams.delete(key);
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    return { handled: true };
  }
  return { handled: false };
}

export function AuthProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [status, setStatus] = useState<AppStatus>('initializing');
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [demoMode, setDemoMode] = useState(storage.isDemoMode());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const running = useRef(false);

  const bootstrap = useCallback(async () => {
    if (running.current) return;
    // 体验模式不查会话，否则会立刻被判定为未登录而踢回登录页。
    if (storage.isDemoMode()) {
      setStatus('ready');
      return;
    }
    // 直达链接：?demo=1 无需点按钮，直接进体验模式（便于分享预览）。
    if (new URL(window.location.href).searchParams.get('demo') === '1') {
      storage.enterDemo(demoRecords);
      setDemoMode(true);
      setUser({ id: 'demo', name: '体验账号' });
      setStatus('ready');
      return;
    }
    running.current = true;
    setStatus('initializing');
    setErrorMessage(null);

    try {
      const callback = await processOAuthCallback();
      if (callback.error) {
        setErrorMessage(callback.error);
        setStatus('signed-out');
        return;
      }

      const { data: session, error } = await cloud.auth.getSession();
      if (error || !session) {
        setStatus('signed-out');
        return;
      }

      // 登录响应里的 user 只有 id/name/avatar，手机号要单独从 /user/me 取。
      // 改密需要手机号，这里补一次资料；取不到也不影响进入应用。
      let profile = session.user as CurrentUser;
      try {
        const me = await cloud.auth.getUser();
        if (me.data) {
          profile = {
            ...profile,
            phone: me.data.phone ?? profile.phone,
            email: me.data.email ?? profile.email,
            name: me.data.name ?? profile.name,
          };
        }
      } catch {
        // 忽略：手机号缺失时改密入口会给出明确提示
      }
      setUser(profile);
      setStatus('loading-data');
      await storage.hydrate();
      setStatus('ready');
    } catch (error) {
      const message = error instanceof Error ? error.message : '加载云端数据失败';
      setErrorMessage(message);
      setStatus('error');
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const unsubscribe = cloud.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        storage.reset();
        setUser(null);
        setStatus('signed-out');
      }
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // 常用设备保活：登录态本来就存在 localStorage 里，SDK 也会在临近过期时自动续期。
  // 这里补两点，减少「放几天再打开就掉线」的概率：
  // 1) 标签页重新可见时主动续期一次，避免首个业务请求撞上已过期的 token；
  // 2) 页面长时间停留时每 20 分钟静默续期一次。
  useEffect(() => {
    const REFRESH_INTERVAL_MS = 20 * 60 * 1000;
    let lastRefreshAt = 0;

    const keepAlive = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastRefreshAt < REFRESH_INTERVAL_MS) return;
      lastRefreshAt = now;
      void cloud.auth.refreshSession();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') keepAlive();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = window.setInterval(keepAlive, REFRESH_INTERVAL_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onSaveError = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      setNoticeMessage(detail ? `保存到云端失败：${detail}` : '保存到云端失败，请检查网络后重试');
    };
    window.addEventListener('cloud-storage-error', onSaveError);
    return () => window.removeEventListener('cloud-storage-error', onSaveError);
  }, []);

  const signOut = useCallback(async () => {
    if (storage.isDemoMode()) {
      storage.reset();
      setDemoMode(false);
      setUser(null);
      setStatus('signed-out');
      return;
    }
    await storage.flush();
    storage.reset();
    await cloud.auth.signOut();
    setUser(null);
    setStatus('signed-out');
  }, []);

  /** 免登录体验：用示例数据填充内存缓存，不产生会话、不写云端。 */
  const enterDemo = useCallback(() => {
    storage.enterDemo(demoRecords);
    setDemoMode(true);
    setUser({ id: 'demo', name: '体验账号' });
    setErrorMessage(null);
    setNoticeMessage(null);
    setStatus('ready');
  }, []);

  const value: AuthContextValue = {
    status,
    user,
    demoMode,
    errorMessage,
    noticeMessage,
    enterDemo,
    signOut,
    reload: () => {
      if (storage.isDemoMode()) {
        setStatus('ready');
        return;
      }
      running.current = false;
      void bootstrap();
    },
    clearNotice: () => setNoticeMessage(null),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return context;
}
