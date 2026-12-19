import { STORAGE_KEYS } from '../types';

export type ThemeKey = 'classic' | 'pine' | 'celadon' | 'indigo' | 'rouge' | 'night';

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
  /** 主题徽标文案（可选） */
  badge?: string;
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
    key: 'pine',
    name: '松墨',
    en: 'Pine Ink',
    tagline: '宣纸暖底 · 松烟墨绿 · 宋体',
    note: '宣纸暖底、松烟墨绿，宋体标题收束重心；像一本安静的私人札记。',
    swatches: ['#F1EEE4', '#FAF8F1', '#211E17', '#2E5B4A', '#9E4A33'],
    badge: '推荐',
  },
  {
    key: 'celadon',
    name: '青瓷',
    en: 'Celadon',
    tagline: '青瓷灰绿 · 细宋宽字距',
    note: '青瓷灰绿作底，细宋体 + 宽字距；安静、清爽，适合长时间阅读与整理。',
    swatches: ['#EDF1EE', '#F9FBF9', '#14231E', '#3D6A60', '#A6553F'],
  },
  {
    key: 'indigo',
    name: '靛青',
    en: 'Indigo Ink',
    tagline: '中性纸灰 · 深靛墨蓝 · 无衬线',
    note: '把高饱和蓝紫换成深靛墨蓝，全无衬线、利落、有编辑杂志的骨感。',
    swatches: ['#EFF1F3', '#FBFCFD', '#131C26', '#22456B', '#B4553A'],
  },
  {
    key: 'rouge',
    name: '绛纸',
    en: 'Rouge Paper',
    tagline: '粉米纸底 · 绛红 · 藏书印',
    note: '粉米纸底配绛红，像旧书的扉页与藏书印；温暖但不甜，照片更显气色。',
    swatches: ['#F4EEE8', '#FCF9F4', '#241B18', '#954639', '#8C3A2D'],
  },
  {
    key: 'night',
    name: '夜墨',
    en: 'Night Ink',
    tagline: '暖黑墨底 · 月白文字 · 青玉',
    note: '暖黑墨底 + 月白文字 + 青玉点缀；深夜久看不刺眼。',
    swatches: ['#12110F', '#1B1916', '#EDE6D6', '#A6C6B0', '#D07A5E'],
  },
];

/** 旧版主题键 → 新主题键：保留老用户已选的气质方向 */
const LEGACY_THEME_MAP: Record<string, ThemeKey> = {
  paper: 'rouge',
  fjord: 'indigo',
  moss: 'pine',
};

export interface ThemePreference {
  theme: ThemeKey;
  /** 是否已经完成过首次主题选择（关闭或点选都算） */
  onboarded: boolean;
  updatedAt: string;
}

export function isValidThemeKey(value: unknown): value is ThemeKey {
  return typeof value === 'string' && THEMES.some((theme) => theme.key === value);
}

/** 把任意存储值规范化为当前有效主题键（含旧主题迁移）；无效返回 null。 */
export function normalizeThemeKey(value: unknown): ThemeKey | null {
  if (isValidThemeKey(value)) return value;
  if (typeof value === 'string' && LEGACY_THEME_MAP[value]) return LEGACY_THEME_MAP[value];
  return null;
}

export function getThemeMeta(key: ThemeKey): ThemeMeta {
  return THEMES.find((theme) => theme.key === key) ?? THEMES[0];
}

/** 读取本地缓存主题；旧主题键自动迁移，读不到或非法时回落到默认主题。 */
export function getStoredLocalTheme(): ThemeKey {
  if (typeof window === 'undefined') return DEFAULT_THEME;
  try {
    const value = window.localStorage.getItem(THEME_LOCAL_KEY);
    const normalized = normalizeThemeKey(value);
    if (normalized && normalized !== value) {
      window.localStorage.setItem(THEME_LOCAL_KEY, normalized);
    }
    return normalized ?? DEFAULT_THEME;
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
  const meta = getThemeMeta(key);
  root.style.backgroundColor = meta.swatches[0];
  if (document.body) document.body.style.backgroundColor = meta.swatches[0];
}

/** 主题偏好保存到云端的键（与 theme.ts 同处，避免 type-only 循环依赖）。 */
export const THEME_STORAGE_KEY = STORAGE_KEYS.THEME;
