import { STORAGE_KEYS } from '../types';

export type ThemeKey = 'classic' | 'paper' | 'fjord' | 'moss' | 'night';

export interface ThemeMeta {
  key: ThemeKey;
  /** 中文名 */
  name: string;
  /** 英文名 */
  en: string;
  /** 一句话气质描述 */
  tagline: string;
  /** 适用氛围说明 */
  note: string;
  /** 主题卡片色板（用于预览点） */
  swatches: string[];
}

export const DEFAULT_THEME: ThemeKey = 'classic';

/** 浏览器本地缓存键：用于 React 加载前应用主题，避免首屏闪烁 */
export const THEME_LOCAL_KEY = 'ps_theme';
/** 体验模式下「首次主题引导已展示」标记 */
export const THEME_DEMO_ONBOARDED_KEY = 'ps_theme_demo_onboarded';

export const THEMES: ThemeMeta[] = [
  {
    key: 'classic',
    name: '晨白',
    en: 'Classic',
    tagline: '原版暖白 · 靛蓝点缀',
    note: '默认主题，清爽克制，延续一直以来的阅读习惯。',
    swatches: ['#faf9f7', '#ffffff', '#4f46e5', '#292524'],
  },
  {
    key: 'paper',
    name: '晨笺',
    en: 'Morning Paper',
    tagline: '纸感手账 · 陶土橘与宋体',
    note: '仿纸质手账与独立杂志排版，暖调耐看，适合长文与照片混排。',
    swatches: ['#f5f0e6', '#fffdf8', '#a65a38', '#2a241d'],
  },
  {
    key: 'fjord',
    name: '雾屿',
    en: 'Fjord Mist',
    tagline: '冷调极简 · 峡湾蓝',
    note: '全无衬线字体与克制的浅灰蓝，界面安静利落，信息密度更高。',
    swatches: ['#f1f4f5', '#ffffff', '#2e5d7b', '#16232c'],
  },
  {
    key: 'moss',
    name: '苔庭',
    en: 'Moss Garden',
    tagline: '自然有机 · 苔绿与燕麦',
    note: '大圆角、柔和标签与陶土色日期，松弛温暖，适合旅行与摄影。',
    swatches: ['#eeeae0', '#faf8f1', '#4c5f3f', '#262e27'],
  },
  {
    key: 'night',
    name: '夜航',
    en: 'Night Flight',
    tagline: '夜间沉浸 · 墨夜与琥珀金',
    note: '带蓝调的墨夜底色配暖象牙白文字，深夜记录不刺眼。',
    swatches: ['#0d1015', '#151a21', '#d9a653', '#ede8dc'],
  },
];

export interface ThemePreference {
  theme: ThemeKey;
  /** 是否已经完成过首次主题选择（关闭或点选都算） */
  onboarded: boolean;
  updatedAt: string;
}

export function isValidThemeKey(value: unknown): value is ThemeKey {
  return typeof value === 'string' && THEMES.some((theme) => theme.key === value);
}

export function getThemeMeta(key: ThemeKey): ThemeMeta {
  return THEMES.find((theme) => theme.key === key) ?? THEMES[0];
}

/** 读取本地缓存主题；SSR / 隐私模式下读不到时回落到默认主题。 */
export function getStoredLocalTheme(): ThemeKey {
  if (typeof window === 'undefined') return DEFAULT_THEME;
  try {
    const value = window.localStorage.getItem(THEME_LOCAL_KEY);
    return isValidThemeKey(value) ? value : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** 缓存到 localStorage，供 index.template.html 在首屏渲染前抢先应用。 */
export function persistLocalTheme(key: ThemeKey): void {
  try {
    window.localStorage.setItem(THEME_LOCAL_KEY, key);
  } catch {
    // 忽略隐私模式 / 存储配额异常：主题仍在本次会话生效
  }
}

/** 把主题写到 <html>：data-theme 驱动 CSS 变量，night 同时标记 dark 便于表单控件。 */
export function applyTheme(key: ThemeKey): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', key);
  root.classList.toggle('dark', key === 'night');
  root.style.colorScheme = key === 'night' ? 'dark' : 'light';
}

/** 主题偏好保存到云端的键（与 theme.ts 同处，避免 type-only 循环依赖）。 */
export const THEME_STORAGE_KEY = STORAGE_KEYS.THEME;
