// User Profile
export interface UserProfile {
  name: string;
  signature: string;
  bio: string;
  avatarPath?: string;
  coverPath?: string;
}

// Quote
export interface Quote {
  id: string;
  content: string;
  author: string;
  source?: string;
  createdAt: string;
  tags: string[];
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

// Local Storage Keys
export const STORAGE_KEYS = {
  PROFILE: 'personal_space_profile',
  QUOTES: 'personal_space_quotes',
  GALLERY: 'personal_space_gallery',
  MOOD_ENTRIES: 'personal_space_mood_entries',
  MOOD_TEMPLATES: 'personal_space_mood_templates',
  CUSTOM_MOODS: 'personal_space_custom_moods',
  MOOD_FILTER: 'personal_space_mood_filter',
  INVENTORY: 'personal_space_inventory',
  GALLERY_CATEGORIES: 'personal_space_gallery_categories',
} as const;
