import React, { useEffect, useState } from 'react';
import { STORAGE_KEYS, UserProfile } from '../types';
import { storage } from '../utils/storage';
import { imageManager } from '../utils/imageManager';

/** 个人资料（昵称/头像）变更广播，供顶部导航等常驻区域同步更新 */
export const PROFILE_UPDATED_EVENT = 'personal-space:profile-updated';

export function notifyProfileChanged(): void {
  window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
}

export interface ProfileIdentity {
  name: string;
  avatarUrl: string;
}

/**
 * 全站统一的个人资料身份：昵称 + 头像地址。
 * 从 personal_space_profile 读取，所有头像位置共用同一份数据来源，
 * 避免顶部账号栏、个人资料卡、作品卡片显示不同的头像/首字母。
 */
export function useProfileIdentity(fallbackName = '我'): ProfileIdentity {
  const [identity, setIdentity] = useState<ProfileIdentity>({ name: fallbackName, avatarUrl: '' });

  useEffect(() => {
    let active = true;
    const load = async () => {
      const saved = storage.get<UserProfile>(STORAGE_KEYS.PROFILE);
      const name = (saved?.name || '').trim() || fallbackName;
      let avatarUrl = '';
      if (saved?.avatarPath) {
        try {
          avatarUrl = (await imageManager.getImageUrl(saved.avatarPath)) || '';
        } catch {
          avatarUrl = '';
        }
      }
      if (active) setIdentity({ name, avatarUrl });
    };
    void load();
    const onChange = () => void load();
    window.addEventListener(PROFILE_UPDATED_EVENT, onChange);
    return () => {
      active = false;
      window.removeEventListener(PROFILE_UPDATED_EVENT, onChange);
    };
  }, [fallbackName]);

  return identity;
}

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASS: Record<AvatarSize, string> = {
  xs: 'w-5 h-5 text-[10px]',
  sm: 'w-7 h-7 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-14 h-14 text-lg',
  xl: 'w-28 h-28 text-4xl',
};

interface UserAvatarProps {
  name?: string;
  avatarUrl?: string | null;
  size?: AvatarSize;
  className?: string;
  alt?: string;
}

/**
 * 统一头像：有头像图时显示图片；否则统一使用靛蓝底 + 昵称首字符。
 * 全站所有头像位置都走此组件，避免各页面各自实现导致外观不一致。
 */
export function UserAvatar({ name, avatarUrl, size = 'sm', className = '', alt = '' }: UserAvatarProps) {
  const label = (name || '').trim();
  const initial = Array.from(label)[0]?.toUpperCase() || '我';
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 select-none ${
        avatarUrl ? 'bg-stone-100' : 'bg-indigo-100 text-indigo-700 font-semibold'
      } ${SIZE_CLASS[size]} ${className}`}
    >
      {avatarUrl ? (
        <img src={avatarUrl} alt={alt || `${label || '用户'}的头像`} className="w-full h-full object-cover" />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
    </span>
  );
}
