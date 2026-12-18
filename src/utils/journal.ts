import { MoodEntry } from '../types';

/**
 * 日志模块的常量与纯函数。
 *
 * 这里只放「不依赖 React、不依赖云端」的逻辑：预置标签、天气选项、
 * 日期分组与格式化。页面层只做调用，避免把分组规则散落在组件里。
 */

/** 预置标签分类：需求说明书 3.3 明确列出的六个 */
export const PRESET_TAGS = ['美食', '影视', '自然风景', '日常', '学习', '运动'] as const;

export interface WeatherOption {
  id: string;
  label: string;
  icon: string;
}

/** 天气选项：晴、多云、阴、雨、雪（需求说明书 3.4） */
export const WEATHER_OPTIONS: WeatherOption[] = [
  { id: 'sunny', label: '晴', icon: '☀️' },
  { id: 'cloudy', label: '多云', icon: '⛅' },
  { id: 'overcast', label: '阴', icon: '☁️' },
  { id: 'rain', label: '雨', icon: '🌧️' },
  { id: 'snow', label: '雪', icon: '❄️' },
];

export function getWeatherOption(id: string | undefined): WeatherOption | null {
  if (!id) return null;
  return WEATHER_OPTIONS.find((option) => option.id === id) ?? null;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 本地时区下的日期键（YYYY-MM-DD），用于按天分组 */
export function toDateKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'unknown';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 月份键（YYYY-MM），用于「按月浏览」与范围下拉 */
export function toMonthKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'unknown';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  if (!y || !m) return monthKey;
  return `${y} 年 ${Number(m)} 月`;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function getDayNumber(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '--' : String(date.getDate());
}

export function getWeekday(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : WEEKDAYS[date.getDay()];
}

export function formatFullDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 ${getWeekday(iso)} ${formatTime(iso)}`;
}

/** 去掉 HTML 标签，用于搜索与摘要 */
export function stripHtml(html: string): string {
  return (html || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

export function isContentEmpty(html: string): boolean {
  return stripHtml(html).length === 0;
}

/**
 * 把富文本转成用于列表摘要的纯文本。
 *
 * 与 stripHtml 的区别：块级标签（段落、列表项、换行）转成空格，
 * 避免 `<p>第一段</p><p>第二段</p>` 直接拼成「第一段第二段」。
 */
export function toPlainSummary(html: string): string {
  return stripHtml(
    (html || '')
      .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export interface DayGroup {
  dateKey: string;
  day: string;
  weekday: string;
  entries: MoodEntry[];
}

export interface MonthGroup {
  monthKey: string;
  label: string;
  days: DayGroup[];
}

/**
 * 按「月 → 日」两级分组，组内按时间倒序。
 * 输入不要求有序：先整体排序再分组，保证最新的一天永远在最上面。
 */
export function groupEntriesByMonth(entries: MoodEntry[]): MonthGroup[] {
  const sorted = [...entries].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const months: MonthGroup[] = [];
  for (const entry of sorted) {
    const monthKey = toMonthKey(entry.createdAt);
    let month = months[months.length - 1];
    if (!month || month.monthKey !== monthKey) {
      month = { monthKey, label: formatMonthLabel(monthKey), days: [] };
      months.push(month);
    }

    const dateKey = toDateKey(entry.createdAt);
    let day = month.days[month.days.length - 1];
    if (!day || day.dateKey !== dateKey) {
      day = {
        dateKey,
        day: getDayNumber(entry.createdAt),
        weekday: getWeekday(entry.createdAt),
        entries: [],
      };
      month.days.push(day);
    }
    day.entries.push(entry);
  }
  return months;
}

/** 统计每个月份条数，供「按月浏览」侧栏显示 */
export function countByMonth(entries: MoodEntry[]): Array<{ monthKey: string; label: string; count: number }> {
  const map = new Map<string, number>();
  for (const entry of entries) {
    const key = toMonthKey(entry.createdAt);
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([monthKey, count]) => ({ monthKey, label: formatMonthLabel(monthKey), count }));
}

/**
 * 可选标签 = 预置分类 ∪ 所有日志已用过的标签。
 * 自定义标签随日志保存，不额外维护标签表（需求说明书 5「标签存储」）。
 */
export function collectTags(entries: MoodEntry[]): string[] {
  const tags = new Set<string>(PRESET_TAGS);
  for (const entry of entries) {
    (entry.tags || []).forEach((tag) => {
      const name = tag.trim();
      if (name) tags.add(name);
    });
  }
  return Array.from(tags);
}
