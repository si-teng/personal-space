import {
  STORAGE_KEYS,
  GalleryItem,
  InventoryItem,
  LongTermData,
  MoodEntry,
  UserProfile,
} from '../types';

/**
 * 导入导出模块划分。
 *
 * 导出时按用户选择的模块分别打包（每个模块一个目录，含该模块的文字数据与图片），
 * 导入时按模块选择性恢复（只写对应存储键、只上传对应图片）。
 * 模块元数据集中在此处，导出器 / 导入器 / UI 复用同一份口径，避免各自推断。
 */

export type BackupModuleId = 'gallery' | 'mood' | 'longterm' | 'inventory' | 'profile';

export interface BackupModuleDef {
  id: BackupModuleId;
  /** 界面显示名 */
  label: string;
  /** 该模块包含的存储键（导出时从这些键取数据，导入时写回这些键） */
  storageKeys: string[];
  /**
   * 该模块图片 ID 的前缀集合。图片 ID 形如 `<prefix>_<ts>_<rand>`，
   * 导出时按前缀过滤出仅属于该模块的图片；导入时只上传该模块目录里的图。
   */
  imagePrefixes: string[];
}

export const BACKUP_MODULES: BackupModuleDef[] = [
  {
    id: 'gallery',
    label: '画廊',
    storageKeys: [STORAGE_KEYS.GALLERY, STORAGE_KEYS.GALLERY_CATEGORIES],
    imagePrefixes: ['gallery_', 'item_'],
  },
  {
    id: 'mood',
    label: '日志',
    storageKeys: [STORAGE_KEYS.MOOD_ENTRIES, STORAGE_KEYS.MOOD_TEMPLATES],
    imagePrefixes: ['journal_'],
  },
  {
    id: 'longterm',
    label: '长期事项',
    storageKeys: [STORAGE_KEYS.LONGTERM],
    imagePrefixes: ['longterm_', 'matter_', 'record_'],
  },
  {
    id: 'inventory',
    label: '物品台账',
    storageKeys: [STORAGE_KEYS.INVENTORY, STORAGE_KEYS.INVENTORY_TAG_COLORS],
    imagePrefixes: ['inventory_', 'manual_'],
  },
  {
    id: 'profile',
    label: '个人数据',
    storageKeys: [
      STORAGE_KEYS.PROFILE,
      STORAGE_KEYS.THEME,
      STORAGE_KEYS.CUSTOM_MOODS,
      STORAGE_KEYS.MOOD_FILTER,
    ],
    imagePrefixes: ['avatar_', 'cover_'],
  },
];

export const ALL_MODULE_IDS: BackupModuleId[] = BACKUP_MODULES.map((m) => m.id);

export function getModuleDef(id: BackupModuleId): BackupModuleDef {
  const def = BACKUP_MODULES.find((m) => m.id === id);
  if (!def) throw new Error(`未知模块: ${id}`);
  return def;
}

/** 判断一个图片 ID 是否属于某个模块（按前缀）。 */
export function imageIdBelongsToModule(imageId: string, moduleId: BackupModuleId): boolean {
  const def = getModuleDef(moduleId);
  return def.imagePrefixes.some((prefix) => imageId.startsWith(prefix));
}

/**
 * 从一组记录对象里，精确提取某个模块实际引用的图片 ID。
 * 以「数据里真正引用的字段」为准（而非按前缀猜），保证导出时不漏、也不多带别的模块的图。
 * records 的 key 为 STORAGE_KEYS 各值。
 */
export function collectModuleImageIds(records: Record<string, unknown>, moduleId: BackupModuleId): Set<string> {
  const refs = new Set<string>();
  const list = <T,>(key: string): T[] => {
    const value = records[key];
    return Array.isArray(value) ? (value as T[]) : [];
  };

  switch (moduleId) {
    case 'gallery':
      list<GalleryItem>(STORAGE_KEYS.GALLERY).forEach((item) =>
        (item.imageUrls || []).forEach((id) => refs.add(id))
      );
      break;
    case 'mood':
      list<MoodEntry>(STORAGE_KEYS.MOOD_ENTRIES).forEach((entry) =>
        (entry.imageUrls || []).forEach((id) => refs.add(id))
      );
      break;
    case 'longterm': {
      const lt = records[STORAGE_KEYS.LONGTERM] as LongTermData | null | undefined;
      (lt?.matters || []).forEach((m) => m.coverImageId && refs.add(m.coverImageId));
      (lt?.records || []).forEach((r) => (r.imageIds || []).forEach((id) => refs.add(id)));
      break;
    }
    case 'inventory':
      list<InventoryItem>(STORAGE_KEYS.INVENTORY).forEach((item) => {
        (item.imageUrls || []).forEach((id) => refs.add(id));
        if (item.manualImageId) refs.add(item.manualImageId);
      });
      break;
    case 'profile': {
      const profile = records[STORAGE_KEYS.PROFILE] as UserProfile | null | undefined;
      if (profile?.avatarPath) refs.add(profile.avatarPath);
      if (profile?.coverPath) refs.add(profile.coverPath);
      break;
    }
  }
  return refs;
}

/** 判断一个图片 ID 是否属于给定模块集合中的任意一个。 */
export function imageIdInModules(imageId: string, moduleIds: BackupModuleId[]): boolean {
  return moduleIds.some((id) => imageIdBelongsToModule(imageId, id));
}

/** 备份包版本号，随结构变化递增。 */
export const BACKUP_FORMAT_VERSION = '3.0';

export interface BackupManifest {
  format: 'personal-space-backup';
  version: string;
  exportedAt: string;
  /** 'all' 表示全量导出，否则为具体模块 id 列表 */
  scope: 'all' | BackupModuleId[];
  /** 各模块统计：条数 + 图片数，供导入界面预览 */
  modules: Array<{
    id: BackupModuleId;
    label: string;
    records: number;
    images: number;
  }>;
}
