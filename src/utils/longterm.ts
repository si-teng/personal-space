import {
  LongTermCategory,
  LongTermCategoryColor,
  LongTermCategoryKind,
  LongTermData,
  LongTermMatter,
  LongTermRecord,
} from '../types';
import { formatMonthLabel, formatTime, getWeekday, stripHtml, toDateKey, toMonthKey, toPlainSummary } from './journal';

/** 事项可选图标（48 个预设） */
export const MATTER_ICONS = [
  // 原 16 个
  '🏔️', '🏃', '📚', '☕', '📷', '🪴', '🎸', '✈️',
  '🎨', '🍳', '💻', '🏠', '🚲', '🎯', '🌱', '📝',
  // 扩充 32 个：乐器/运动/学习/生活/数码/理财/宠物/自然等
  '🎹', '🎵', '🎮', '🎬', '📖', '✍️', '🧘', '🏊',
  '⚽', '🏀', '🏸', '🏓', '🚴', '🧗', '🏕️', '🧳',
  '🚗', '🎤', '💡', '🔬', '🧠', '💰', '📈', '🛠️',
  '🍜', '🐶', '🐱', '🌿', '🌻', '🎓', '💼', '🚀',
] as const;

export interface MatterColorOption {
  key: string;
  label: string;
  hex: string;
}

/** 事项主题色（图标底色，6 色） */
export const MATTER_COLORS: MatterColorOption[] = [
  { key: 'indigo', label: '靛蓝', hex: '#6366f1' },
  { key: 'amber', label: '琥珀', hex: '#f59e0b' },
  { key: 'green', label: '草绿', hex: '#10b981' },
  { key: 'sky', label: '天青', hex: '#0ea5e9' },
  { key: 'rose', label: '玫红', hex: '#f43f5e' },
  { key: 'violet', label: '紫藤', hex: '#8b5cf6' },
];

export const CATEGORY_COLORS: LongTermCategoryColor[] = ['amber', 'green', 'sky', 'violet', 'rose'];

/** 默认三类分类：花销 / 成就 / 过程 */
export function createDefaultCategories(): LongTermCategory[] {
  return [
    { id: 'expense', name: '花销', color: 'amber', kind: 'expense', isDefault: true },
    { id: 'achievement', name: '成就', color: 'green', kind: 'achievement', isDefault: true },
    { id: 'progress', name: '过程', color: 'sky', kind: 'progress', isDefault: true },
  ];
}

export function newCategoryId(): string {
  return `ltc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/** 为新增自定义分类挑选一个尚未使用的颜色 */
export function pickCategoryColor(used: LongTermCategoryColor[]): LongTermCategoryColor {
  const preferred: LongTermCategoryColor[] = ['violet', 'rose', 'amber', 'green', 'sky'];
  return preferred.find((color) => !used.includes(color)) ?? 'violet';
}

export function catColor(color: string) {
  const key = (CATEGORY_COLORS as string[]).includes(color) ? color : 'violet';
  return {
    soft: `rgb(var(--c-cat-${key}-soft))`,
    soft55: `rgb(var(--c-cat-${key}-soft) / 0.55)`,
    soft60: `rgb(var(--c-cat-${key}-soft) / 0.6)`,
    ink: `rgb(var(--c-cat-${key}-ink))`,
    dot: `rgb(var(--c-cat-${key}-dot))`,
    border: `rgb(var(--c-cat-${key}-dot) / 0.32)`,
  };
}

export function matterTint(color: string) {
  if (color === 'indigo' || !color) {
    return {
      soft: 'rgb(var(--c-accent-soft))',
      soft55: 'rgb(var(--c-accent-soft) / 0.55)',
      ink: 'rgb(var(--c-accent-strong))',
      dot: 'rgb(var(--c-accent))',
      border: 'rgb(var(--c-accent-border))',
    };
  }
  return catColor(color);
}

/** 分类 kinds 的展示文案 */
export const CATEGORY_KIND_LABELS: Record<LongTermCategoryKind, string> = {
  expense: '花销',
  achievement: '成就',
  progress: '过程',
  custom: '自定义',
};

/** 把云端读回的原始数据规整成可用结构，兼容缺字段的旧/手工数据 */
export function normalizeLongTermData(raw: unknown): LongTermData {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<LongTermData>;
  const matters: LongTermMatter[] = Array.isArray(source.matters)
    ? source.matters.map((item) => {
        const categories = Array.isArray(item.categories) && item.categories.length > 0
          ? item.categories
          : createDefaultCategories();
        return {
          id: item.id,
          name: item.name || '未命名事项',
          goal: item.goal || '',
          icon: item.icon || '🎯',
          color: item.color || 'indigo',
          coverImageId: item.coverImageId || undefined,
          categories,
          displayedCategoryIds: Array.isArray(item.displayedCategoryIds) ? item.displayedCategoryIds : undefined,
          status: item.status === 'done' ? 'done' : 'active',
          createdAt: item.createdAt || new Date().toISOString(),
          updatedAt: item.updatedAt || item.createdAt || new Date().toISOString(),
        };
      })
    : [];
  const records: LongTermRecord[] = Array.isArray(source.records)
    ? source.records.map((item) => ({
        id: item.id,
        matterId: item.matterId,
        categoryId: item.categoryId,
        title: item.title || '',
        content: item.content || '',
        occurredAt: item.occurredAt || item.createdAt || new Date().toISOString(),
        amount: typeof item.amount === 'number' && Number.isFinite(item.amount) ? item.amount : undefined,
        achievement: item.achievement || undefined,
        imageIds: Array.isArray(item.imageIds) ? item.imageIds.filter(Boolean) : [],
        createdAt: item.createdAt || item.occurredAt || new Date().toISOString(),
        updatedAt: item.updatedAt || item.createdAt || new Date().toISOString(),
      }))
    : [];
  return { matters, records };
}

/**
 * 解析详情页三栏展示的分类：
 * 优先按事项保存的展示顺序；已删除的跳过，不足 3 个按分类列表顺序补足。
 */
export function resolveDisplayedCategories(matter: LongTermMatter): LongTermCategory[] {
  const byId = new Map(matter.categories.map((item) => [item.id, item]));
  const out: LongTermCategory[] = [];
  for (const id of matter.displayedCategoryIds || []) {
    const category = byId.get(id);
    if (category && !out.includes(category)) out.push(category);
    if (out.length >= 3) break;
  }
  for (const category of matter.categories) {
    if (out.length >= 3) break;
    if (!out.includes(category)) out.push(category);
  }
  return out;
}

/** 事项封面：优先自定义封面，其次最近一条含图记录的首图 */
export function getMatterCoverId(matter: LongTermMatter, records: LongTermRecord[]): string | null {
  if (matter.coverImageId) return matter.coverImageId;
  const latestWithImage = records
    .filter((record) => record.matterId === matter.id && (record.imageIds || []).length > 0)
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())[0];
  return latestWithImage?.imageIds[0] ?? null;
}

export function countByCategory(records: LongTermRecord[]): Map<string, number> {
  const counts = new Map<string, number>();
  records.forEach((record) => counts.set(record.categoryId, (counts.get(record.categoryId) ?? 0) + 1));
  return counts;
}

export interface MatterStats {
  recordCount: number;
  totalSpend: number;
  durationDays: number;
  lastUpdated: string;
}

export function getMatterStats(
  matter: LongTermMatter,
  records: LongTermRecord[],
  now: number = Date.now()
): MatterStats {
  const own = records.filter((record) => record.matterId === matter.id);
  const categoryById = new Map(matter.categories.map((item) => [item.id, item]));
  const totalSpend = own.reduce((sum, record) => {
    const kind = categoryById.get(record.categoryId)?.kind;
    if (kind !== 'expense') return sum;
    const amount = Number(record.amount);
    return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
  }, 0);

  const timestamps = own.flatMap((record) => [
    Date.parse(record.occurredAt),
    Date.parse(record.updatedAt),
  ]);
  timestamps.push(Date.parse(matter.createdAt), Date.parse(matter.updatedAt));
  const lastTimestamp = Math.max(...timestamps.filter((value) => Number.isFinite(value)));
  const lastUpdated = Number.isFinite(lastTimestamp) ? new Date(lastTimestamp).toISOString() : matter.updatedAt;

  const start = Date.parse(matter.createdAt);
  const end = matter.status === 'done' ? Math.max(start, Date.parse(matter.updatedAt) || now) : now;
  const durationDays = Number.isFinite(start)
    ? Math.max(1, Math.floor((Math.max(end, start) - start) / 86400000) + 1)
    : 1;

  return { recordCount: own.length, totalSpend, durationDays, lastUpdated };
}

export function formatAmount(value: number): string {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value || 0);
}

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** ISO → datetime-local 输入值（本地时区，YYYY-MM-DDTHH:mm） */
export function toDateTimeLocalValue(iso: string | undefined): string {
  const date = iso ? new Date(iso) : new Date();
  const valid = Number.isNaN(date.getTime()) ? new Date() : date;
  return `${valid.getFullYear()}-${String(valid.getMonth() + 1).padStart(2, '0')}-${String(valid.getDate()).padStart(2, '0')}T${String(valid.getHours()).padStart(2, '0')}:${String(valid.getMinutes()).padStart(2, '0')}`;
}

/** datetime-local 输入值 → ISO；无效输入返回 null */
export function fromDateTimeLocalValue(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function formatRecordDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 ${getWeekday(iso)} ${formatTime(iso)}`;
}

export interface LongTermDayGroup {
  dateKey: string;
  dayLabel: string;
  weekday: string;
  records: LongTermRecord[];
}

export interface LongTermMonthGroup {
  monthKey: string;
  label: string;
  days: LongTermDayGroup[];
}

/** 按「年 月 → 日」分组记录页，组内与分组间按记录时间排序 */
export function groupRecordsByMonth(
  records: LongTermRecord[],
  order: 'desc' | 'asc' = 'desc'
): LongTermMonthGroup[] {
  const sorted = [...records].sort((a, b) => {
    const diff = new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime();
    return order === 'desc' ? -diff : diff;
  });

  const months: LongTermMonthGroup[] = [];
  for (const record of sorted) {
    const monthKey = toMonthKey(record.occurredAt);
    let month = months[months.length - 1];
    if (!month || month.monthKey !== monthKey) {
      month = { monthKey, label: formatMonthLabel(monthKey), days: [] };
      months.push(month);
    }
    const dateKey = toDateKey(record.occurredAt);
    let day = month.days[month.days.length - 1];
    if (!day || day.dateKey !== dateKey) {
      const date = new Date(record.occurredAt);
      day = {
        dateKey,
        dayLabel: `${date.getMonth() + 1}月${String(date.getDate()).padStart(2, '0')}日`,
        weekday: getWeekday(record.occurredAt),
        records: [],
      };
      month.days.push(day);
    }
    day.records.push(record);
  }
  return months;
}

/** 记录页关键词过滤（主题 / 正文 / 获得成就） */
export function filterRecordsByKeyword(records: LongTermRecord[], keyword: string): LongTermRecord[] {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return records;
  return records.filter((record) => {
    const title = (record.title || '').toLowerCase();
    const summary = toPlainSummary(record.content).toLowerCase();
    const achievement = (record.achievement || '').toLowerCase();
    return title.includes(kw) || summary.includes(kw) || achievement.includes(kw);
  });
}

export function recordSummary(record: LongTermRecord): string {
  return toPlainSummary(record.content);
}

export function recordPlainText(record: LongTermRecord): string {
  return stripHtml(record.content);
}

export function getCategoryById(matter: LongTermMatter | undefined, categoryId: string | undefined): LongTermCategory | undefined {
  if (!matter || !categoryId) return undefined;
  return matter.categories.find((item) => item.id === categoryId);
}

/** 收集长期事项模块引用的全部图片 ID（封面 + 记录图片），供孤儿清理判定 */
export function collectLongTermImageIds(data: LongTermData): string[] {
  const ids = new Set<string>();
  data.matters.forEach((matter) => {
    if (matter.coverImageId) ids.add(matter.coverImageId);
  });
  data.records.forEach((record) => {
    (record.imageIds || []).forEach((id) => ids.add(id));
  });
  return Array.from(ids);
}

/** 把展示分类限制为存在的分类，并补足到最多 3 个（用于保存设置/删除分类后） */
export function normalizeDisplayedIds(matter: LongTermMatter, selected: string[]): string[] {
  const valid = matter.categories.map((item) => item.id);
  const out: string[] = [];
  for (const id of selected) {
    if (valid.includes(id) && !out.includes(id)) out.push(id);
    if (out.length >= 3) break;
  }
  for (const id of valid) {
    if (out.length >= 3) break;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}
