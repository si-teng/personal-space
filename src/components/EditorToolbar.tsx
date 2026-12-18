import React from 'react';
import { Bold, Italic, Underline as UnderlineIcon, List, ListOrdered, Quote as QuoteIcon, Indent, Outdent } from 'lucide-react';
import { applyIndent } from '../utils/editorIndent';

interface EditorToolbarProps {
  // tiptap 的 Editor 类型随版本变化，这里沿用项目既有写法放宽为 any
  editor: any;
}

/**
 * 富文本工具条：加粗、斜体、下划线、无序/有序列表、引用、首行缩进。
 * 日志正文、模板编辑与长期事项记录页共用一份，避免多处按钮样式漂移。
 */
export const EditorToolbar: React.FC<EditorToolbarProps> = ({ editor }) => {
  if (!editor) return null;

  const buttonClass = (active: boolean) =>
    `p-2 rounded-lg transition-colors ${
      active ? 'bg-indigo-100 text-indigo-600' : 'text-stone-500 hover:bg-stone-100'
    }`;

  return (
    <div className="flex flex-wrap items-center gap-1 p-2 border-b border-stone-100 bg-stone-50/70 rounded-t-xl">
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBold().run()}
        className={buttonClass(editor.isActive('bold'))}
        title="加粗"
      >
        <Bold size={16} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleItalic().run()}
        className={buttonClass(editor.isActive('italic'))}
        title="斜体"
      >
        <Italic size={16} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleUnderline().run()}
        className={buttonClass(editor.isActive('underline'))}
        title="下划线"
      >
        <UnderlineIcon size={16} />
      </button>
      <div className="w-px h-6 bg-stone-200 mx-1 self-center" />
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBulletList().run()}
        className={buttonClass(editor.isActive('bulletList'))}
        title="无序列表"
      >
        <List size={16} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
        className={buttonClass(editor.isActive('orderedList'))}
        title="有序列表"
      >
        <ListOrdered size={16} />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
        className={buttonClass(editor.isActive('blockquote'))}
        title="引用"
      >
        <QuoteIcon size={16} />
      </button>
      <div className="w-px h-6 bg-stone-200 mx-1 self-center" />
      <button
        type="button"
        onClick={() => applyIndent(editor, 1)}
        className={buttonClass(false)}
        title="首行缩进（Tab）"
      >
        <Indent size={16} />
      </button>
      <button
        type="button"
        onClick={() => applyIndent(editor, -1)}
        className={buttonClass(false)}
        title="取消缩进（Shift+Tab）"
      >
        <Outdent size={16} />
      </button>
    </div>
  );
};
