// User Profile
export interface UserProfile {
  name: string;
  signature: string;
  bio: string;
  avatarPath?: string;
  coverPath?: string;
}

// Gallery Item
export interface GalleryItem {
  id: string;
  title: string;
  description: string;
  imageUrls: string[];
  /**
   * 显式封面指向 imageUrls 中的某一项。
   * 为空或指向已不存在的图片时，封面自动回落到 imageUrls[0]；
   * 两者都取不到即表示这条记录没有任何照片。
   */
  coverImageId?: string;
  category: string;
  createdAt: string;
  story?: string;
  likes?: Like[];
  comments?: Comment[];
}

export interface Like {
  id: string;
  userName: string;
  createdAt: string;
}

export interface Comment {
  id: string;
  userName: string;
  content: string;
  createdAt: string;
}

// Mood Entry
export interface MoodEntry {
  id: string;
  content: string;
  mood: string;
  templateId?: string;
  createdAt: string;
  /** 日志图片 ID 列表，第一张为封面；旧数据无此字段时按空处理 */
  imageUrls?: string[];
  /** 显式封面；为空或指向已不存在的图片时回落到 imageUrls[0] */
  coverImageId?: string;
  /** 标签名列表（预置分类 + 自定义），统一存字符串 */
  tags?: string[];
  /** 地点文本，选填 */
  location?: string;
  /** 天气标识，取 WEATHER_OPTIONS 的 id，选填 */
  weather?: string;
}

export interface MoodTemplate {
  id: string;
  name: string;
  content: string;
  isDefault: boolean;
}

// Custom Mood
export interface CustomMood {
  id: string;
  name: string;
  icon: string;
  color: string;
  isDefault: boolean;
}

// Mood Filter
export interface MoodFilter {
  dateRange: 'all' | 'thisMonth' | 'custom';
  startDate?: string;
  endDate?: string;
  selectedMoods: string[];
}

// Inventory Item
export interface InventoryItem {
  id: string;
  name: string;
  imageUrls: string[];
  /** 显式封面；为空时回落到 imageUrls[0] */
  coverImageId?: string;
  purchaseDate: string;
  retireDate?: string;
  cost: number;
  category: string;
  costViewMode?: 'daily' | 'weekly' | 'monthly' | 'yearly';
  notes?: string;
  manualUrl?: string;
  manualImageId?: string;
  createdAt: string;
}

// Long-term Matter（长期事项）
export type LongTermCategoryColor = 'amber' | 'green' | 'sky' | 'violet' | 'rose';
export type LongTermCategoryKind = 'expense' | 'achievement' | 'progress' | 'custom';

export interface LongTermCategory {
  id: string;
  name: string;
  color: LongTermCategoryColor;
  /** 决定记录页的专属字段：花销→金额，成就→获得成就，过程/自定义→均不显示 */
  kind: LongTermCategoryKind;
  /** 默认三类标记，仅用于界面提示 */
  isDefault?: boolean;
}

export interface LongTermMatter {
  id: string;
  name: string;
  /** 一句话目标，选填 */
  goal?: string;
  /** 事项图标（emoji） */
  icon: string;
  /** 事项主题色（图标底色） */
  color: string;
  /** 事项封面：1 张，选填；未上传时按最近含图记录兜底展示 */
  coverImageId?: string;
  categories: LongTermCategory[];
  /** 详情页展示的三栏分类（按左→右顺序，最多 3 个）；缺省取分类列表前三个 */
  displayedCategoryIds?: string[];
  status: 'active' | 'done';
  createdAt: string;
  updatedAt: string;
}

export interface LongTermRecord {
  id: string;
  matterId: string;
  categoryId: string;
  /** 主题（记录页标题，必填，40 字上限） */
  title: string;
  /** 记录内容（富文本 HTML） */
  content: string;
  /** 记录时间（可修改，支持补记） */
  occurredAt: string;
  /** 金额：仅「花销」类记录使用，选填 */
  amount?: number;
  /** 获得成就：仅「成就」类记录使用，选填 */
  achievement?: string;
  /** 记录图片 ID 列表，最多 9 张，首张为封面 */
  imageIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LongTermData {
  matters: LongTermMatter[];
  records: LongTermRecord[];
}

// Local Storage Keys
export const STORAGE_KEYS = {
  PROFILE: 'personal_space_profile',
  GALLERY: 'personal_space_gallery',
  MOOD_ENTRIES: 'personal_space_mood_entries',
  MOOD_TEMPLATES: 'personal_space_mood_templates',
  CUSTOM_MOODS: 'personal_space_custom_moods',
  MOOD_FILTER: 'personal_space_mood_filter',
  INVENTORY: 'personal_space_inventory',
  /** 物品台账标签颜色映射：{ [标签名]: 颜色索引 } */
  INVENTORY_TAG_COLORS: 'personal_space_inventory_tag_colors',
  GALLERY_CATEGORIES: 'personal_space_gallery_categories',
  /** 长期事项：{ matters: LongTermMatter[], records: LongTermRecord[] } */
  LONGTERM: 'personal_space_longterm',
  /** 主题偏好：{ theme, onboarded, updatedAt } */
  THEME: 'personal_space_theme',
} as const;
