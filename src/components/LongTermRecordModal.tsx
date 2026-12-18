import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Underline from '@tiptap/extension-underline';
import { X, Save, Loader2, AlertCircle, Trash2, Check, Calendar } from 'lucide-react';
import { LongTermMatter, LongTermRecord } from '../types';
import { catColor, matterTint, toDateTimeLocalValue } from '../utils/longterm';
import { isContentEmpty } from '../utils/journal';
import { Indent } from '../utils/editorIndent';
import { isTopModalLayer, popModalLayer, pushModalLayer } from '../utils/modalStack';
import { ImageUploader } from './ImageUploader';
import { EditorToolbar } from './EditorToolbar';

const LAYER_ID = 'longterm-record-modal';

export interface RecordDraft {
  categoryId: string;
  title: string;
  content: string;
  occurredAt: string;
  amount?: number;
  achievement?: string;
  imageIds: string[];
}

interface LongTermRecordModalProps {
  matter: LongTermMatter;
  /** 为空表示新建；非空表示编辑该记录页 */
  record: LongTermRecord | null;
  /** 新建时默认选中的分类（例如从某一栏的空状态直接新建） */
  initialCategoryId?: string;
  onUploaded: (id: string) => void;
  onCancel: () => void;
  onSubmit: (draft: RecordDraft) => void | Promise<void>;
  onDelete?: () => void;
}

export const LongTermRecordModal: React.FC<LongTermRecordModalProps> = ({
  matter,
  record,
  initialCategoryId,
  onUploaded,
  onCancel,
  onSubmit,
  onDelete,
}) => {
  const initialCategory =
    matter.categories.find((item) => item.id === record?.categoryId) ||
    matter.categories.find((item) => item.id === initialCategoryId) ||
    matter.categories[0];

  const [categoryId, setCategoryId] = useState(initialCategory?.id ?? '');
  const [title, setTitle] = useState(record?.title ?? '');
  const [occurredAtInput, setOccurredAtInput] = useState(toDateTimeLocalValue(record?.occurredAt));
  const [amountInput, setAmountInput] = useState(
    record?.amount !== undefined && record?.amount !== null ? String(record.amount) : ''
  );
  const [achievement, setAchievement] = useState(record?.achievement ?? '');
  const [imageIds, setImageIds] = useState<string[]>(record?.imageIds ?? []);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const savingRef = useRef(false);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      Placeholder.configure({ placeholder: '记录这一页的内容…' }),
      Indent,
    ],
    content: record?.content ?? '',
  });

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

  const activeCategory = useMemo(
    () => matter.categories.find((item) => item.id === categoryId) ?? matter.categories[0],
    [matter.categories, categoryId]
  );
  const kind = activeCategory?.kind ?? 'custom';
  const showAmount = kind === 'expense';
  const showAchievement = kind === 'achievement';
  const tint = matterTint(matter.color);

  const handleSave = async () => {
    if (savingRef.current) return;
    if (uploading) {
      setError('图片还在上传，请稍候再保存');
      return;
    }
    if (!activeCategory) {
      setError('请选择一个内容分类');
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('请填写记录页主题');
      return;
    }
    const occurredDate = new Date(occurredAtInput);
    if (!occurredAtInput || Number.isNaN(occurredDate.getTime())) {
      setError('请选择有效的记录时间');
      return;
    }
    const content = editor?.getHTML() ?? '';
    if (isContentEmpty(content) && imageIds.length === 0) {
      setError('写点内容，或者至少添加一张图片');
      return;
    }

    let amount: number | undefined;
    if (showAmount && amountInput.trim()) {
      const parsed = Number(amountInput);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setError('金额请输入不小于 0 的数字');
        return;
      }
      amount = Math.round(parsed * 100) / 100;
    }
    const trimmedAchievement = showAchievement ? achievement.trim() : '';

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        categoryId: activeCategory.id,
        title: trimmedTitle,
        content,
        occurredAt: occurredDate.toISOString(),
        amount,
        achievement: trimmedAchievement || undefined,
        imageIds,
      });
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '保存失败，请重试');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  let sideText: React.ReactNode;
  if (kind === 'expense') {
    sideText = (
      <>保存后将出现在 <b className="text-indigo-700">「{activeCategory?.name || '花销'}」</b> 分类的时间轴里，金额会自动计入「累计花销」。</>
    );
  } else if (kind === 'achievement') {
    sideText = (
      <>保存后将出现在 <b className="text-indigo-700">「{activeCategory?.name || '成就'}」</b> 分类的时间轴里；成就记录可填写「获得成就」。</>
    );
  } else if (kind === 'progress') {
    sideText = (
      <>保存后将出现在 <b className="text-indigo-700">「{activeCategory?.name || '过程'}」</b> 分类的时间轴里；过程记录只填主题、时间、内容与图片。</>
    );
  } else {
    sideText = (
      <>保存后将出现在 <b className="text-indigo-700">「{activeCategory?.name || '自定义'}」</b> 分类的时间轴里；自定义分类不显示金额或获得成就输入框。</>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[60] bg-stone-900/45 flex items-center justify-center p-3 sm:p-4"
      onClick={() => !saving && onCancel()}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="bg-white rounded-2xl w-full max-w-[980px] modal-sheet-92 flex flex-col shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        {/* 头部 */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3 sm:pb-4 border-b border-stone-100 flex items-start justify-between gap-3 sm:gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-semibold text-stone-800">
                {record ? '编辑记录页' : '新建记录页'}
              </h2>
              <span
                className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-lg text-xs font-medium"
                style={{ backgroundColor: tint.soft, color: tint.ink }}
              >
                <span>{matter.icon}</span>
                <span className="truncate max-w-[120px] sm:max-w-[180px]">{matter.name}</span>
              </span>
            </div>
            <p className="mt-1 text-xs text-stone-400 leading-relaxed">
              记录这一页的内容，保存后会按记录时间排入事项时间轴。
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {record && onDelete && (
              <button
                type="button"
                onClick={onDelete}
                disabled={saving}
                className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50"
                title="删除这页记录"
              >
                <Trash2 size={17} />
              </button>
            )}
            <button
              type="button"
              onClick={() => !saving && onCancel()}
              disabled={saving}
              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 disabled:opacity-50"
              title="关闭"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* 主体 */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-4 sm:gap-6">
            {/* 左栏 */}
            <div className="space-y-4 min-w-0">
              {/* 内容分类 */}
              <div>
                <div className="mb-2 text-xs font-medium text-stone-500">
                  内容分类 <span className="text-rose-500">*</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {matter.categories.map((category) => {
                    const style = catColor(category.color);
                    const selected = category.id === activeCategory?.id;
                    return (
                      <button
                        key={category.id}
                        type="button"
                        onClick={() => setCategoryId(category.id)}
                        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs border transition-all ${
                          selected ? 'font-medium' : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                        }`}
                        style={
                          selected
                            ? { backgroundColor: style.soft, borderColor: style.border, color: style.ink }
                            : undefined
                        }
                      >
                        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: style.dot }} />
                        {category.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 主题 */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-stone-500">
                    主题 <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-[11px] text-stone-400">{title.length} / 40</span>
                </div>
                <input
                  type="text"
                  value={title}
                  maxLength={40}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="用一句话概括这一页记录"
                  className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500 text-stone-800"
                />
              </div>

              {/* 时间 + 分类专属字段 */}
              <div className={showAmount || showAchievement ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
                <div className={showAmount || showAchievement ? '' : 'sm:w-[296px]'}>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-stone-500">
                      记录时间 <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[11px] text-stone-400">可修改 · 支持补记</span>
                  </div>
                  <div className="relative">
                    <Calendar size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
                    <input
                      type="datetime-local"
                      value={occurredAtInput}
                      onChange={(event) => setOccurredAtInput(event.target.value)}
                      className="w-full h-10 pl-9 pr-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500 text-stone-800"
                    />
                  </div>
                </div>

                {showAmount && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-stone-500">金额</label>
                      <span className="text-[11px] text-stone-400">选填 · 仅花销</span>
                    </div>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-stone-400 pointer-events-none">¥</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={amountInput}
                        onChange={(event) => setAmountInput(event.target.value)}
                        placeholder="0.00"
                        className="w-full h-10 pl-7 pr-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500 text-stone-800 placeholder:text-stone-400"
                      />
                    </div>
                  </div>
                )}

                {showAchievement && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-stone-500">获得成就</label>
                      <span className="text-[11px] text-stone-400">选填</span>
                    </div>
                    <input
                      type="text"
                      value={achievement}
                      maxLength={40}
                      onChange={(event) => setAchievement(event.target.value)}
                      placeholder="例如：装备 24 项一次备齐"
                      className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500 text-stone-800 placeholder:text-stone-400"
                    />
                  </div>
                )}
              </div>

              {/* 记录内容 */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-stone-500">记录内容</span>
                  <span className="text-[11px] text-stone-400">Tab 首行缩进 · Shift+Tab 取消</span>
                </div>
                <div className="border border-stone-200 rounded-xl overflow-hidden bg-white">
                  <EditorToolbar editor={editor} />
                  <div className="p-3 min-h-[220px] prose max-w-none text-base text-stone-700">
                    <EditorContent editor={editor} />
                  </div>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 text-red-600 text-xs">
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  <span className="flex-1">{error}</span>
                </div>
              )}
            </div>

            {/* 右栏：图片 */}
            <div className="min-w-0 lg:border-l lg:border-stone-100 lg:pl-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-stone-500">记录图片</span>
                <span className="text-[11px] text-stone-400">{imageIds.length} / 9</span>
              </div>
              <ImageUploader
                images={imageIds}
                onChange={setImageIds}
                onUploaded={onUploaded}
                onUploadingChange={setUploading}
                uploadPrefix="longterm"
                maxImages={9}
                sortable
                emptyLabel="还没有图片"
                emptyHint="点击选择，或直接把图片拖进来"
              />
              <p className="mt-3 text-[11.5px] leading-relaxed text-stone-400">
                桌面可拖拽、手机用图片右下角左右按钮调整顺序，首张作为封面。
                <br />
                列表统一显示 4:3 缩略图，查看大图时为原图、不压缩。
              </p>
              <div className="mt-3 p-3 rounded-xl bg-indigo-50 text-xs leading-relaxed text-stone-600">
                {sideText}
              </div>
            </div>
          </div>
        </div>

        {/* 底部 */}
        <div className="px-4 sm:px-6 py-3 sm:py-3.5 border-t border-stone-100 bg-stone-50/50 flex items-center justify-end gap-2 sm:gap-2.5 shrink-0">
          <span className="mr-auto text-[11.5px] text-stone-400 hidden sm:inline">
            保存后自动同步到云端，可在任意设备查看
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
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
            {saving ? '保存中…' : uploading ? '上传中…' : '保存记录'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default LongTermRecordModal;
