import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X, Plus, GripVertical, Trash2, Image as ImageIcon, Loader2, Save, AlertCircle,
  ChevronUp, ChevronDown,
} from 'lucide-react';
import { LongTermCategory, LongTermMatter } from '../types';
import {
  CATEGORY_COLORS,
  MATTER_COLORS,
  MATTER_ICONS,
  catColor,
  createDefaultCategories,
  matterTint,
  newCategoryId,
  pickCategoryColor,
} from '../utils/longterm';
import { ImageUploader } from './ImageUploader';
import { imageManager } from '../utils/imageManager';
import { isTopModalLayer, popModalLayer, pushModalLayer } from '../utils/modalStack';

const LAYER_ID = 'longterm-matter-modal';

export interface MatterDraft {
  name: string;
  goal?: string;
  icon: string;
  color: string;
  coverImageId?: string;
  categories: LongTermCategory[];
  status: 'active' | 'done';
}

interface LongTermMatterModalProps {
  /** 为空表示新建；非空表示编辑该事项 */
  matter: LongTermMatter | null;
  onCancel: () => void;
  onSubmit: (draft: MatterDraft) => void | Promise<void>;
  /** 本次会话新上传的图片，取消时由父组件清理 */
  onUploaded: (id: string) => void;
}

export const LongTermMatterModal: React.FC<LongTermMatterModalProps> = ({
  matter,
  onCancel,
  onSubmit,
  onUploaded,
}) => {
  const [name, setName] = useState(matter?.name ?? '');
  const [goal, setGoal] = useState(matter?.goal ?? '');
  const [color, setColor] = useState(matter?.color ?? 'indigo');
  const [icon, setIcon] = useState(matter?.icon ?? MATTER_ICONS[0]);
  const [coverIds, setCoverIds] = useState<string[]>(matter?.coverImageId ? [matter.coverImageId] : []);
  const [categories, setCategories] = useState<LongTermCategory[]>(
    matter?.categories?.length ? matter.categories : createDefaultCategories()
  );
  const [newCategoryName, setNewCategoryName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const savingRef = useRef(false);
  const categoryNameRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    pushModalLayer(LAYER_ID);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !isTopModalLayer(LAYER_ID)) return;
      event.preventDefault();
      if (!savingRef.current) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      popModalLayer(LAYER_ID);
    };
  }, [onCancel]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // 封面预览（缩略图）
  useEffect(() => {
    let cancelled = false;
    const id = coverIds[0];
    if (!id) {
      setCoverUrl('');
      return;
    }
    (async () => {
      try {
        const url = await imageManager.getDisplayUrl(id);
        if (!cancelled) setCoverUrl(url || '');
      } catch {
        if (!cancelled) setCoverUrl('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [coverIds]);

  const tint = useMemo(() => matterTint(color), [color]);

  const addCategory = () => {
    const value = newCategoryName.trim();
    if (!value) return;
    if (categories.length >= 8) {
      setError('最多添加 8 个内容分类');
      return;
    }
    if (categories.some((item) => item.name.trim() === value)) {
      setError(`已存在同名分类「${value}」`);
      return;
    }
    setError('');
    setCategories((prev) => [
      ...prev,
      {
        id: newCategoryId(),
        name: value,
        color: pickCategoryColor(prev.map((item) => item.color)),
        kind: 'custom',
      },
    ]);
    setNewCategoryName('');
  };

  const renameCategory = (id: string, value: string) => {
    setCategories((prev) => prev.map((item) => (item.id === id ? { ...item, name: value } : item)));
  };

  const removeCategory = (id: string) => {
    if (categories.length <= 1) {
      setError('至少保留一个内容分类');
      return;
    }
    setError('');
    setCategories((prev) => prev.filter((item) => item.id !== id));
  };

  const moveCategory = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= categories.length || to >= categories.length) return;
    setCategories((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    if (uploading) {
      setError('封面图片还在上传，请稍候再保存');
      return;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请填写事项名称');
      return;
    }
    if (trimmedName.length > 20) {
      setError('事项名称最多 20 个字');
      return;
    }
    if (categories.length === 0) {
      setError('至少保留一个内容分类');
      return;
    }
    const cleaned = categories.map((item) => ({ ...item, name: item.name.trim() }));
    if (cleaned.some((item) => !item.name)) {
      setError('内容分类名称不能为空，请补全或删除空分类');
      return;
    }
    const names = cleaned.map((item) => item.name);
    if (new Set(names).size !== names.length) {
      setError('内容分类名称不能重复');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        name: trimmedName,
        goal: goal.trim() || undefined,
        icon,
        color,
        coverImageId: coverIds[0] || undefined,
        categories: cleaned,
        status: matter?.status ?? 'active',
      });
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '保存失败，请重试');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-stone-900/45 flex items-center justify-center p-3 sm:p-4"
      onClick={() => !saving && onCancel()}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="bg-white rounded-2xl w-full max-w-[920px] modal-sheet-92 flex flex-col shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        {/* 头部 */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3 sm:pb-4 border-b border-stone-100 flex items-start justify-between gap-3 sm:gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-stone-800">
              {matter ? '编辑长期事项' : '新建长期事项'}
            </h2>
            <p className="mt-1 text-xs text-stone-400 leading-relaxed">
              给这件要做很久的事起个名字，上传一张封面图，并设定想记录的内容分类。
            </p>
          </div>
          <button
            type="button"
            onClick={() => !saving && onCancel()}
            disabled={saving}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 disabled:opacity-50 shrink-0"
            title="关闭"
          >
            <X size={18} />
          </button>
        </div>

        {/* 主体 */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_278px] gap-4 sm:gap-6">
            <div className="space-y-4 min-w-0">
              {/* 名称 */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-stone-500">
                    事项名称 <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-[11px] text-stone-400">{name.length} / 20</span>
                </div>
                <input
                  type="text"
                  value={name}
                  maxLength={20}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如：川西自驾筹备"
                  className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500 text-stone-800"
                />
              </div>

              {/* 目标 */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-stone-500">一句话目标</label>
                  <span className="text-[11px] text-stone-400">选填</span>
                </div>
                <textarea
                  value={goal}
                  maxLength={80}
                  rows={2}
                  onChange={(event) => setGoal(event.target.value)}
                  placeholder="用一句话说明这件事想做成什么样"
                  className="w-full px-3 py-2 text-sm border border-stone-200 rounded-xl bg-white outline-none resize-none focus:ring-2 focus:ring-indigo-500 text-stone-800"
                />
              </div>

              {/* 主题色 */}
              <div>
                <div className="mb-2 text-xs font-medium text-stone-500">主题色</div>
                <div className="flex items-center gap-3">
                  {MATTER_COLORS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => setColor(option.key)}
                      title={option.label}
                      aria-label={`主题色：${option.label}`}
                      className={`w-6 h-6 rounded-full transition-transform ${
                        color === option.key ? 'ring-2 ring-offset-2 ring-indigo-400 scale-105' : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: option.hex }}
                    />
                  ))}
                </div>
              </div>

              {/* 图标 */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-stone-500">事项图标</span>
                  <span className="text-[11px] text-stone-400">选择 1 个 · 共 {MATTER_ICONS.length} 个</span>
                </div>
                <div className="grid grid-cols-8 sm:grid-cols-10 gap-1.5">
                  {MATTER_ICONS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setIcon(item)}
                      title={item}
                      className={`h-9 rounded-lg flex items-center justify-center text-lg transition-colors border ${
                        icon === item
                          ? 'bg-indigo-50 border-indigo-200'
                          : 'bg-stone-50 border-transparent hover:bg-stone-100'
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>

              {/* 封面 */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-stone-500">事项封面</span>
                  <span className="text-[11px] text-stone-400">选填 · 1 张</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 sm:gap-4 items-stretch sm:items-start">
                  <div className="w-full sm:w-48 shrink-0">
                    <ImageUploader
                      images={coverIds}
                      onChange={setCoverIds}
                      maxImages={1}
                      uploadPrefix="longterm"
                      gridClassName="grid-cols-1"
                      onUploaded={onUploaded}
                      onUploadingChange={setUploading}
                      emptyLabel="上传封面"
                      emptyHint="点击或拖入一张图片"
                    />
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-stone-400 pt-0 sm:pt-1">
                    用于总览卡片与详情页顶部的概览图。沿用现有图片上传逻辑：自动生成 480px 缩略图，查看大图用原图，HEIC 自动转 JPG。
                  </p>
                </div>
              </div>

              {/* 内容分类 */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-stone-500">内容分类</span>
                  <span className="text-[11px] text-stone-400">记录页按分类归入对应时间轴</span>
                </div>
                <div className="space-y-1.5">
                  {categories.map((category, index) => {
                    const style = catColor(category.color);
                    const isDragTarget = dragOverIndex === index && dragIndex !== null && dragIndex !== index;
                    return (
                      <div
                        key={category.id}
                        onDragOver={(event) => {
                          if (dragIndex === null) return;
                          event.preventDefault();
                          setDragOverIndex(index);
                        }}
                        onDrop={(event) => {
                          if (dragIndex === null) return;
                          event.preventDefault();
                          moveCategory(dragIndex, index);
                          setDragIndex(null);
                          setDragOverIndex(null);
                        }}
                        className={`flex items-center gap-1.5 sm:gap-2 h-10 sm:h-9 px-2 sm:px-2.5 rounded-lg border bg-white transition-colors ${
                          isDragTarget ? 'border-indigo-300 ring-2 ring-indigo-200' : 'border-stone-200'
                        } ${dragIndex === index ? 'opacity-55' : ''}`}
                      >
                        <span
                          className="hidden sm:inline-flex text-stone-300 cursor-grab active:cursor-grabbing shrink-0"
                          draggable
                          onDragStart={(event) => {
                            event.dataTransfer.effectAllowed = 'move';
                            event.dataTransfer.setData('text/plain', String(index));
                            setDragIndex(index);
                          }}
                          onDragEnd={() => {
                            setDragIndex(null);
                            setDragOverIndex(null);
                          }}
                          title="拖拽调整分类顺序"
                        >
                          <GripVertical size={15} />
                        </span>
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: style.dot }} />
                        <input
                          ref={(element) => {
                            categoryNameRefs.current[index] = element;
                          }}
                          type="text"
                          value={category.name}
                          maxLength={10}
                          onChange={(event) => renameCategory(category.id, event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              addCategory();
                            }
                          }}
                          className="flex-1 min-w-0 bg-transparent outline-none text-sm text-stone-700"
                        />
                        <span className="text-[10.5px] text-stone-400 bg-stone-100 rounded px-1.5 py-0.5 shrink-0">
                          {category.isDefault ? '默认' : '自定义'}
                        </span>
                        {/* 触屏设备用上下按钮代替拖拽排序 */}
                        <span className="inline-flex sm:hidden items-center shrink-0">
                          <button
                            type="button"
                            onClick={() => moveCategory(index, index - 1)}
                            disabled={index === 0}
                            aria-label={`上移分类「${category.name || '未命名'}」`}
                            className="p-1 rounded text-stone-400 hover:text-stone-600 disabled:opacity-25"
                          >
                            <ChevronUp size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveCategory(index, index + 1)}
                            disabled={index === categories.length - 1}
                            aria-label={`下移分类「${category.name || '未命名'}」`}
                            className="p-1 rounded text-stone-400 hover:text-stone-600 disabled:opacity-25"
                          >
                            <ChevronDown size={14} />
                          </button>
                        </span>
                        <button
                          type="button"
                          onClick={() => removeCategory(category.id)}
                          disabled={categories.length <= 1}
                          title={categories.length <= 1 ? '至少保留一个分类' : `删除分类「${category.name || '未命名'}」`}
                          className="p-1 rounded text-stone-400 hover:text-red-500 hover:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed shrink-0"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="text"
                    value={newCategoryName}
                    maxLength={10}
                    onChange={(event) => setNewCategoryName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addCategory();
                      }
                    }}
                    placeholder="添加自定义内容，如：路线、灵感、身体反馈…"
                    className="flex-1 min-w-0 h-9 px-3 text-sm border border-dashed border-stone-300 rounded-lg bg-white outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-300 text-stone-700 placeholder:text-stone-400"
                  />
                  <button
                    type="button"
                    onClick={addCategory}
                    disabled={!newCategoryName.trim()}
                    className="inline-flex items-center gap-1 h-9 px-3 rounded-lg border border-dashed border-stone-300 text-xs text-stone-500 hover:text-indigo-600 hover:border-indigo-300 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                  >
                    <Plus size={14} /> 添加
                  </button>
                </div>
                <p className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-stone-400">
                  <span className="mt-1.5 w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: 'rgb(var(--c-cat-amber-dot))' }} />
                  <span>
                    默认包含「花销 / 成就 / 过程」三类，可改名、删除或拖拽排序；「花销」记录可填金额并计入累计花销，「成就」记录可填获得成就。
                  </span>
                </p>
              </div>

              {error && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 text-red-600 text-xs">
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  <span className="flex-1">{error}</span>
                </div>
              )}
            </div>

            {/* 右侧实时预览（窄屏隐藏，避免表单过长） */}
            <div className="hidden md:block bg-warm-gray rounded-2xl border border-stone-200/70 p-4 self-start min-w-0">
              <div className="text-[11px] font-semibold tracking-wider text-stone-400 mb-2.5">卡片预览</div>

              <article className="bg-white rounded-2xl border border-stone-100 p-4 shadow-sm flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className="w-11 h-11 rounded-xl flex items-center justify-center text-xl shrink-0"
                    style={{ backgroundColor: tint.soft }}
                  >
                    {icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="text-base font-semibold text-stone-800 truncate">{name.trim() || '未命名事项'}</h3>
                      <span
                        className="shrink-0 inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-[11px] font-medium"
                        style={{
                          backgroundColor: matter?.status === 'done' ? 'rgb(var(--c-subtle))' : 'rgb(var(--c-cat-green-soft))',
                          color: matter?.status === 'done' ? 'rgb(var(--c-ink-3))' : 'rgb(var(--c-cat-green-ink))',
                        }}
                      >
                        {matter?.status === 'done' ? '已完成' : '进行中'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-stone-400 line-clamp-2">
                      {goal.trim() || '一句话目标会显示在这里'}
                    </p>
                  </div>
                </div>

                <div className="relative aspect-video rounded-xl overflow-hidden bg-stone-100">
                  {coverIds[0] ? (
                    coverUrl ? (
                      <img src={coverUrl} alt="事项封面预览" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-stone-300">
                        <ImageIcon size={22} />
                      </div>
                    )
                  ) : (
                    <div
                      className="w-full h-full flex flex-col items-center justify-center gap-1.5"
                      style={{ backgroundColor: tint.soft }}
                    >
                      <span className="text-4xl leading-none opacity-90">{icon}</span>
                      <span className="text-[11px] text-stone-400">暂未上传封面 · 自动取最新记录图</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {categories.map((category) => {
                    const style = catColor(category.color);
                    return (
                      <span
                        key={category.id}
                        className="inline-flex items-center gap-1 h-6 px-2 rounded-lg text-[11px] font-medium"
                        style={{ backgroundColor: style.soft, color: style.ink }}
                      >
                        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: style.dot }} />
                        {category.name.trim() || '未命名'}
                      </span>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between border-t border-stone-100 pt-2.5 text-[11.5px] text-stone-400">
                  <span>0 页记录 · 更新于 刚刚</span>
                  <span className="text-indigo-600 font-medium">进入事项 ›</span>
                </div>
              </article>

              <p className="mt-3 text-[11px] leading-relaxed text-stone-400">
                保存后显示在「长期事项」总览中。
                <br />
                封面未上传时，会自动取最近一条含图记录的首图。
              </p>
            </div>
          </div>
        </div>

        {/* 底部 */}
        <div className="px-4 sm:px-6 py-3 sm:py-3.5 border-t border-stone-100 bg-stone-50/50 flex items-center justify-end gap-2 sm:gap-2.5 shrink-0">
          <span className="mr-auto text-[11.5px] text-stone-400 hidden sm:inline">
            {matter ? '保存后立即生效，记录页与分类计数保持关联' : '创建后生成一条空的时间轴，可随时回来补充记录'}
          </span>
          <button
            type="button"
            onClick={() => !saving && onCancel()}
            disabled={saving}
            className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 rounded-xl border border-stone-200 text-sm text-stone-600 hover:bg-stone-50 disabled:opacity-50 transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || uploading}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            {saving ? '保存中…' : uploading ? '封面上传中…' : matter ? '保存修改' : '创建事项'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default LongTermMatterModal;
