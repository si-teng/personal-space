import { useState, useEffect, useCallback } from 'react';
import { storage } from '../utils/storage';

/**
 * 云端持久化的状态 Hook。
 *
 * 已从浏览器 localStorage 迁移到云数据库：读写统一经由 storage 层，
 * 登录后随账号同步到任意设备。保留原有 3 元组接口，调用方无需改动。
 */
export function useLocalStorage<T>(key: string, initialValue: T) {
  const [value, setValue] = useState<T>(() => {
    const cached = storage.get<T>(key);
    return cached ?? initialValue;
  });

  useEffect(() => {
    const current = storage.get<T>(key);
    if (current !== value) storage.set(key, value);
  }, [key, value]);

  const remove = useCallback(() => {
    storage.remove(key);
    setValue(initialValue);
  }, [key, initialValue]);

  return [value, setValue, remove] as const;
}
