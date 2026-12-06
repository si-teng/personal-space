import { STORAGE_KEYS } from '../types';
import { storage } from './storage';

/**
 * 备份辅助：数据已全部存于云端，此处的导出/导入走 storage 缓存快照。
 * 主流程的导入导出请使用 dataExporter / dataImporter。
 */
export const fileStorage = {
  async exportAllData(): Promise<void> {
    const snapshot: Record<string, unknown> = {};
    (Object.keys(STORAGE_KEYS) as Array<keyof typeof STORAGE_KEYS>).forEach((name) => {
      const value = storage.get(STORAGE_KEYS[name]);
      if (value !== null && value !== undefined) snapshot[STORAGE_KEYS[name]] = value;
    });

    const blob = new Blob(
      [
        JSON.stringify(
          { data: snapshot, exportTime: new Date().toISOString(), source: 'cloud' },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `personal-space-backup-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  },

  async importFromFile(file: File): Promise<boolean> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const parsed = storage.importFromJSON<{ data?: Record<string, unknown> }>(
          event.target?.result as string
        );
        if (!parsed?.data) {
          resolve(false);
          return;
        }
        Object.entries(parsed.data).forEach(([key, value]) => storage.set(key, value));
        resolve(true);
      };
      reader.onerror = () => resolve(false);
      reader.readAsText(file);
    });
  },
};
