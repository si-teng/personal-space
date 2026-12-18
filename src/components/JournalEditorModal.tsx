import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Underline from '@tiptap/extension-underline';
import { Save, Loader2, AlertCircle, Plus, MapPin, Trash2 } from 'lucide-react';
import { CustomMood, MoodEntry, MoodTemplate } from '../types';
import { ImageUploader } from './ImageUploader';
import { EditorToolbar } from './EditorToolbar';
import { WEATHER_OPTIONS, formatFullDateTime, isContentEmpty } from '../utils/journal';
import { Indent } from '../utils/editorIndent';
import { isTopModalLayer, popModalLayer, pushModalLayer } from '../utils/modalStack';

const LAYER_ID = 'journal-editor';

export interface JournalDraft {
  content: string;
  mood: string;
  templateId?: string;
  imageIds: string[];
  coverId?: string;
  tags: string[];
  location?: string;
  weather?: string;
}

interface JournalEditorModalProps {
  /** 为空表示新建；非空表示编辑该条日志 */
  entry: MoodEntry | null;
  moods: CustomMood[];
  templates: MoodTemplate[];
  /** 可选标签：预置分类 + 已有日志用过的标签 */
  availableTags: string[];
  /** 每成功上传一张就回调，父组件据此记录「本次会话新增」，取消时清理 */
  onUploaded: (id: string) => void;
  onCancel: () => void;
  onSubmit: (draft: JournalDraft) => void | Promise<void>;
  /** 打开心情管理弹窗（由父组件统一承载，避免层级冲突） */
  onOpenMoodManager: () => void;
  /** 编辑已有日志时提供删除入口；二次确认由父组件统一处理 */
  onDelete?: () => void;
}

/**
 * 写日志弹窗（桌面端宽屏左右分栏）。
 *
 * 左栏：心情、模板、正文；右栏：照片、标签、地点与天气。
 * 日期时间不提供任何输入控件——保存时由父组件记录当前时刻。
 */
export const JournalEditorModal: React.FC<JournalEditorModalProps> = ({
  entry,
  moods,
  templates,
  availableTags,
  onUploaded,
  onCancel,
  onSubmit,
  onOpenMoodManager,
  onDelete,
}) => {
  const [mood, setMood] = useState(entry?.mood ?? moods[0]?.id ?? 'happy');
  const [templateId, setTemplateId] = useState(entry?.templateId ?? '');
  const [imageIds, setImageIds] = useState<string[]>(entry?.imageUrls ?? []);
  const [coverId, setCoverId] = useState<string>(entry?.coverImageId ?? '');
  const [tags, setTags] = useState<string[]>(entry?.tags ?? []);
  const [location, setLocation] = useState(entry?.location ?? '');
  const [weather, setWeather] = useState(entry?.weather ?? '');
  const [newTag, setNewTag] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const savingRef = useRef(false);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      Placeholder.configure({ placeholder: '今天发生了什么？' }),
      Indent,
    ],
    content: entry?.content ?? '',
  });

  // Esc 只关闭最上层浮层：确认框、图片预览在栈顶时不会被一起关掉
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

  /** 标签池：预置与已用标签，再并上本条已选，避免新建标签后立刻消失 */
  const tagPool = useMemo(() => {
    const pool = new Set<string>(availableTags);
    tags.forEach((tag) => pool.add(tag));
    return Array.from(pool);
  }, [availableTags, tags]);

  const toggleTag = useCallback((tag: string) => {
    setTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  }, []);

  const handleAddTag = () => {
    const name = newTag.trim();
    if (!name) return;
    if (!tags.includes(name)) setTags((prev) => [...prev, name]);
    setNewTag('');
  };

  const applyTemplate = (nextTemplateId: string) => {
    setTemplateId(nextTemplateId);
    const template = templates.find((item) => item.id === nextTemplateId);
    if (!template || !editor) return;
    // 套模板会覆盖正文：只有正文为空时才自动写入，避免误删已写内容
    if (isContentEmpty(editor.getHTML())) {
      editor.commands.setContent(template.content);
    }
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    if (uploading) {
      setError('照片还在上传，请稍候再保存');
      return;
    }
    const content = editor?.getHTML() ?? '';
    if (isContentEmpty(content) && imageIds.length === 0) {
      setError('写点什么，或者至少添加一张照片');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        content,
        mood,
        templateId: templateId || undefined,
        imageIds,
        coverId: coverId || undefined,
        tags,
        location: location.trim() || undefined,
        weather: weather || undefined,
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
      {/*
        弹窗主体不使用 framer-motion 入场动画：列表重渲染会让动画反复重启，
        对话框可能长期停在 opacity 0，表现为「点了没反应」。
      */}
      <div
        onClick={(event) => event.stopPropagation()}
        className="bg-white rounded-2xl w-full max-w-[1100px] modal-sheet-90 flex flex-col shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        {/* 顶栏：取消 / 标题 / 保存 */}
        <div className="h-14 px-4 sm:px-6 border-b border-stone-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onCancel}
              disabled={saving}
              className="text-sm text-stone-500 hover:text-stone-700 disabled:opacity-50"
            >
              取消
            </button>
            {entry && onDelete && (
              <button
                type="button"
                onClick={onDelete}
                disabled={saving}
                className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50"
                title="删除这条日志"
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
          <h2 className="text-base font-semibold text-stone-800">
            {entry ? '编辑日志' : '写日志'}
          </h2>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || uploading}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            {saving ? '保存中…' : uploading ? '上传中…' : '保存'}
          </button>
        </div>

        {/* 主体：左右分栏 */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_440px] overflow-y-auto">
          {/* 左栏：心情 / 模板 / 正文 */}
          <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 min-w-0">
            <div>
              <div className="text-xs font-medium text-stone-400 mb-2">此刻心情</div>
              <div className="flex flex-wrap gap-2">
                {moods.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMood(item.id)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm border transition-all ${
                      mood === item.id
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700 font-medium'
                        : 'border-stone-200 text-stone-600 hover:bg-stone-50'
                    }`}
                  >
                    <span>{item.icon}</span>
                    <span>{item.name}</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onOpenMoodManager}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-sm border border-dashed border-stone-300 text-stone-400 hover:text-indigo-600 hover:border-indigo-300"
                >
                  <Plus size={14} /> 自定义
                </button>
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-stone-400 mb-2">模板</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setTemplateId('')}
                  className={`px-3 py-1.5 rounded-full text-xs transition-colors ${
                    templateId === ''
                      ? 'bg-stone-800 text-white'
                      : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  不使用
                </button>
                {templates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => applyTemplate(template.id)}
                    className={`px-3 py-1.5 rounded-full text-xs transition-colors ${
                      templateId === template.id
                        ? 'bg-stone-800 text-white'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    {template.name}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-stone-400">
                正文已有内容时，套模板不会覆盖已写文字。
              </p>
            </div>

            <div>
              <div className="text-xs font-medium text-stone-400 mb-2">正文</div>
              <div className="border border-stone-200 rounded-xl overflow-hidden">
                <EditorToolbar editor={editor} />
                <div className="p-3 min-h-[220px] prose max-w-none text-base text-stone-700">
                  <EditorContent editor={editor} />
                </div>
              </div>
              <p className="mt-1.5 text-xs text-stone-400">
                Tab 首行缩进、Shift+Tab 取消缩进；在列表中按 Tab 可下沉一级。
              </p>
            </div>
          </div>

          {/* 右栏：照片 / 标签 / 地点与天气 */}
          <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 bg-stone-50/60 border-t lg:border-t-0 lg:border-l border-stone-100 min-w-0">
            <div>
              <div className="text-xs font-medium text-stone-400 mb-2">
                照片（可拖拽排序，手机用图片右下角左右按钮；第一张为封面）
              </div>
              <ImageUploader
                images={imageIds}
                onChange={setImageIds}
                coverId={coverId || undefined}
                onCoverChange={setCoverId}
                onUploaded={onUploaded}
                onUploadingChange={setUploading}
                uploadPrefix="journal"
                maxImages={9}
                sortable
                alwaysShowActions
                gridClassName="grid-cols-2 sm:grid-cols-3"
                emptyLabel="还没有照片"
                emptyHint="点击选择，或直接把图片拖进来"
              />
            </div>

            <div>
              <div className="text-xs font-medium text-stone-400 mb-2">
                标签（预置分类 + 自定义）
              </div>
              <div className="flex flex-wrap gap-2">
                {tagPool.map((tag) => {
                  const active = tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${
                        active
                          ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                          : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
              <div className="mt-2.5 flex items-center gap-2">
                <input
                  type="text"
                  value={newTag}
                  onChange={(event) => setNewTag(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleAddTag();
                    }
                  }}
                  placeholder="新建标签"
                  className="flex-1 min-w-0 px-3 py-1.5 text-xs border border-stone-200 rounded-lg bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddTag}
                  disabled={!newTag.trim()}
                  className="px-3 py-1.5 text-xs rounded-lg border border-dashed border-stone-300 text-stone-500 hover:text-indigo-600 hover:border-indigo-300 disabled:opacity-50"
                >
                  ＋ 新建
                </button>
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-stone-400 mb-2">地点与天气（选填）</div>
              <div className="flex items-center gap-2 px-3 py-2 border border-stone-200 rounded-xl bg-white mb-2.5">
                <MapPin size={14} className="text-stone-400 shrink-0" />
                <input
                  type="text"
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                  placeholder="添加地点"
                  className="flex-1 min-w-0 text-sm bg-transparent outline-none text-stone-700 placeholder:text-stone-400"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {WEATHER_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setWeather(weather === option.id ? '' : option.id)}
                    className={`flex items-center gap-1 px-3 py-1.5 rounded-full text-xs border transition-colors ${
                      weather === option.id
                        ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                        : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                    }`}
                  >
                    <span>{option.icon}</span>
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 text-red-600 text-xs">
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                <span className="flex-1">{error}</span>
              </div>
            )}
          </div>
        </div>

        <div className="h-11 px-4 sm:px-6 border-t border-stone-100 flex items-center justify-center text-center text-xs text-stone-400 shrink-0">
          {entry
            ? `记录于 ${formatFullDateTime(entry.createdAt)}，时间不可修改`
            : '时间自动记录为保存时刻，不可修改'}
        </div>
      </div>
    </div>
  );
};

export default JournalEditorModal;
