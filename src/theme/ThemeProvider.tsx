import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from '../cloud/AuthProvider';
import { storage } from '../utils/storage';
import { STORAGE_KEYS } from '../types';
import {
  DEFAULT_THEME,
  THEME_DEMO_ONBOARDED_KEY,
  ThemeKey,
  ThemePreference,
  applyTheme,
  getStoredLocalTheme,
  normalizeThemeKey,
  persistLocalTheme,
} from '../utils/theme';

interface ThemeContextValue {
  theme: ThemeKey;
  /** 主题预览窗口是否打开 */
  switcherOpen: boolean;
  /** 是否为「首次登录自动弹出」的引导模式 */
  firstRun: boolean;
  setTheme: (key: ThemeKey) => void;
  openSwitcher: () => void;
  closeSwitcher: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const { status, demoMode, user } = useAuth();
  const [theme, setThemeState] = useState<ThemeKey>(getStoredLocalTheme);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [firstRun, setFirstRun] = useState(false);
  /** 记录已完成初始化的登录会话，避免同一次登录重复弹出引导 */
  const bootstrappedFor = useRef<string | null>(null);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  // 退出登录后清空会话标记，下次登录重新读取该账号的主题偏好
  useEffect(() => {
    if (status !== 'ready') bootstrappedFor.current = null;
  }, [status]);

  const persistPreference = useCallback(
    (key: ThemeKey) => {
      if (demoMode) {
        try {
          window.localStorage.setItem(THEME_DEMO_ONBOARDED_KEY, '1');
        } catch {
          // 忽略：仅影响体验模式下次是否再次弹出引导
        }
        return;
      }
      const pref: ThemePreference = {
        theme: key,
        onboarded: true,
        updatedAt: new Date().toISOString(),
      };
      storage.set(STORAGE_KEYS.THEME, pref);
    },
    [demoMode]
  );

  // 进入应用后读取该账号的主题偏好；没有记录则视为首次登录，自动弹出预览窗口。
  const sessionKey = status === 'ready' ? (demoMode ? 'demo' : user?.id ?? 'user') : null;
  useEffect(() => {
    if (!sessionKey || bootstrappedFor.current === sessionKey) return;
    bootstrappedFor.current = sessionKey;

    if (demoMode) {
      let done = false;
      try {
        done = window.localStorage.getItem(THEME_DEMO_ONBOARDED_KEY) === '1';
      } catch {
        done = false;
      }
      if (!done) {
        setFirstRun(true);
        setSwitcherOpen(true);
      }
      return;
    }

    const pref = storage.get<ThemePreference>(STORAGE_KEYS.THEME);
    // 旧版主题键（paper / fjord / moss）自动迁移到对应的新主题，避免老用户被重置为默认
    const storedTheme = pref ? normalizeThemeKey(pref.theme) : null;
    if (pref && storedTheme) {
      setThemeState(storedTheme);
      applyTheme(storedTheme);
      persistLocalTheme(storedTheme);
      if (storedTheme !== pref.theme) {
        storage.set<ThemePreference>(STORAGE_KEYS.THEME, {
          ...pref,
          theme: storedTheme,
          updatedAt: new Date().toISOString(),
        });
      }
      if (!pref.onboarded) {
        setFirstRun(true);
        setSwitcherOpen(true);
      }
      return;
    }

    // 首次登录（云端尚无主题记录）：回到默认主题并展示预览窗口，
    // 避免同一设备上沿用上一个账号遗留的本地主题缓存
    setThemeState(DEFAULT_THEME);
    applyTheme(DEFAULT_THEME);
    persistLocalTheme(DEFAULT_THEME);
    setFirstRun(true);
    setSwitcherOpen(true);
  }, [sessionKey, demoMode]);

  const chooseTheme = useCallback(
    (key: ThemeKey) => {
      setThemeState(key);
      applyTheme(key);
      persistLocalTheme(key);
      persistPreference(key);
    },
    [persistPreference]
  );

  const openSwitcher = useCallback(() => {
    setFirstRun(false);
    setSwitcherOpen(true);
  }, []);

  const closeSwitcher = useCallback(() => {
    setSwitcherOpen(false);
    if (firstRun) {
      // 未点选直接关闭也记为完成引导，保留当前（默认或上次）主题
      persistPreference(theme);
      setFirstRun(false);
    }
  }, [firstRun, persistPreference, theme]);

  return (
    <ThemeContext.Provider
      value={{
        theme: theme ?? DEFAULT_THEME,
        switcherOpen,
        firstRun,
        setTheme: chooseTheme,
        openSwitcher,
        closeSwitcher,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme 必须在 ThemeProvider 内使用');
  return context;
}
