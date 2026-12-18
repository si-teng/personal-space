import React, { useEffect, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Underline from '@tiptap/extension-underline';
import { X, Trash2, Plus, Download, Upload } from 'lucide-react';
import { CustomMood, MoodTemplate } from '../types';
import CustomMoodManager from './CustomMoodManager';
import { EditorToolbar } from './EditorToolbar';
import { isContentEmpty } from '../utils/journal';
import { Indent } from '../utils/editorIndent';
import { popModalLayer, pushModalLayer } from '../utils/modalStack';

const LAYER_ID = 'journal-manage';

interface JournalManageModalProps {
  moods: CustomMood[];
  onMoodsChange: (moods: CustomMood[]) => void;
  templates: MoodTemplate[];
  onTemplatesChange: (templates: MoodTemplate[]) => void;
  onDeleteTemplate: (template: MoodTemplate) => void;
  onExportCSV: () => void;
  onImportCSV: (file: File) => void;
  onClose: () => void;
}

/**
 * 日志管理弹窗：自定义心情、模板管理、导入导出。
 *
 * 故意不绑定 Esc：内嵌的自定义心情组件自带一层弹窗，
 * 在这里响应 Esc 会把父弹窗先关掉，留下一个悬空的子弹窗。
 */
export const JournalManageModal: React.FC<JournalManageModalProps> = ({
  moods,
  onMoodsChange,
  templates,
  onTemplatesChange,
  onDeleteTemplate,
  onExportCSV,
  onImportCSV,
  onClose,
}) => {
  const [newTemplateName, setNewTemplateName] = useState('');
  const [notice, setNotice] = useState('');

  const templateEditor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      Placeholder.configure({ placeholder: '编辑模板内容...' }),
      Indent,
    ],
    content: '',
  });

  // 压入层级栈但不监听 Esc：阻止下层写作弹窗在此时被 Esc 关闭
  useEffect(() => {
    pushModalLayer(LAYER_ID);
    return () => popModalLayer(LAYER_ID);
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const handleAddTemplate = () => {
    const name = newTemplateName.trim();
    const content = templateEditor?.getHTML() ?? '';
    if (!name) {
      setNotice('请先填写模板名称');
      return;
    }
    if (isContentEmpty(content)) {
      setNotice('模板内容不能为空');
      return;
    }
    if (templates.some((item) => item.name === name)) {
      setNotice('已有同名模板');
      return;
    }
    onTemplatesChange([
      ...templates,
      { id: `tpl_${Date.now()}`, name, content, isDefault: false },
    ]);
    setNewTemplateName('');
    templateEditor?.commands.clearContent(true);
    setNotice('');
  };

  return (
    <div
      className="fixed inset-0 z-[65] bg-stone-900/45 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="bg-white rounded-2xl w-full max-w-2xl modal-sheet-90 flex flex-col shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        <div className="h-14 px-4 sm:px-6 border-b border-stone-100 flex items-center justify-between shrink-0">
          <h2 className="text-base font-semibold text-stone-800">日志管理</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-stone-100 rounded-lg text-stone-400 hover:text-stone-600"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-6 sm:space-y-7">
          {/* 心情管理 */}
          <section>
            <h3 className="text-xs font-medium text-stone-400 mb-3">自定义心情</h3>
            <CustomMoodManager moods={moods} onMoodsChange={onMoodsChange} />
          </section>

          {/* 模板管理 */}
          <section>
            <h3 className="text-xs font-medium text-stone-400 mb-3">模板管理</h3>
            <div className="space-y-2 mb-4">
              {templates.length === 0 ? (
                <p className="text-xs text-stone-400">还没有模板</p>
              ) : (
                templates.map((template) => (
                  <div
                    key={template.id}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-stone-50 text-sm text-stone-700"
                  >
                    <span className="truncate">{template.name}</span>
                    {template.isDefault ? (
                      <span className="text-[11px] text-stone-400 shrink-0">默认</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onDeleteTemplate(template)}
                        className="p-1 text-stone-400 hover:text-red-500 shrink-0"
                        title="删除模板"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={newTemplateName}
                onChange={(event) => setNewTemplateName(event.target.value)}
                placeholder="新模板名称"
                className="w-full px-3 py-2 border border-stone-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              />
              <div className="border border-stone-200 rounded-xl overflow-hidden">
                <EditorToolbar editor={templateEditor} />
                <div className="p-3 min-h-[110px] prose max-w-none text-sm text-stone-700">
                  <EditorContent editor={templateEditor} />
                </div>
              </div>
              {notice && <p className="text-xs text-red-500">{notice}</p>}
              <button
                type="button"
                onClick={handleAddTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs hover:bg-indigo-700"
              >
                <Plus size={14} /> 添加模板
              </button>
            </div>
          </section>

          {/* 导入导出 */}
          <section>
            <h3 className="text-xs font-medium text-stone-400 mb-3">导入与导出</h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onExportCSV}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-stone-200 rounded-lg text-sm text-stone-600 hover:bg-stone-50"
              >
                <Download size={15} /> 导出 CSV
              </button>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-stone-200 rounded-lg text-sm text-stone-600 hover:bg-stone-50 cursor-pointer">
                <Upload size={15} /> 导入 CSV
                <input
                  type="file"
                  accept=".csv"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) onImportCSV(file);
                    event.target.value = '';
                  }}
                />
              </label>
            </div>
            <p className="mt-2 text-[11px] text-stone-400 leading-relaxed">
              CSV 只包含文字内容。日志照片随「数据管理 → 导出完整包」一起导出，换设备时用完整包导入才不会丢图。
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};

export default JournalManageModal;
