import { Extension } from '@tiptap/react';

/** 首行缩进上限：每级 2 个汉字宽，最多 4 级 */
export const MAX_INDENT_LEVEL = 4;

/**
 * 直接改事务设置段落缩进，不依赖 updateAttributes 对空选区/跨段分支的细节行为。
 *
 * - 光标在段落内：只改当前段落；
 * - 选中多个段落：同步升降选中范围内的所有段落。
 */
export function applyIndent(editor: any, delta: number): boolean {
  const { state, view } = editor;
  const { selection } = state;
  const clamp = (level: number) => Math.min(MAX_INDENT_LEVEL, Math.max(0, level));

  if (selection.empty) {
    const { $from } = selection;
    if ($from.parent.type.name !== 'paragraph') return false;
    const current = Number($from.parent.attrs.indent) || 0;
    const next = clamp(current + delta);
    if (next === current) return true;
    const pos = $from.before($from.depth);
    const tr = state.tr.setNodeMarkup(pos, undefined, { ...$from.parent.attrs, indent: next });
    view.dispatch(tr);
    return true;
  }

  let tr = state.tr;
  let changed = false;
  state.doc.nodesBetween(selection.from, selection.to, (node: any, pos: number) => {
    if (node.type.name !== 'paragraph') return true;
    const current = Number(node.attrs.indent) || 0;
    const next = clamp(current + delta);
    if (next !== current) {
      tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
      changed = true;
    }
    return false;
  });
  if (changed) view.dispatch(tr);
  return true;
}

/**
 * 编辑器缩进扩展。
 *
 * 行为：
 * - 普通段落按 Tab：整段增加首行缩进（text-indent: 2em / 4em …），Shift+Tab 减少；
 * - 在列表项里按 Tab：交给 ProseMirror 的 sinkListItem，下沉一级列表（Shift+Tab 上提）。
 *
 * 缩进值写在段落属性 `indent` 上，保存到日志时随 HTML 输出
 * `<p data-indent="1" style="text-indent: 2em">`，列表页与详情直接渲染即可还原。
 */
export const Indent = Extension.create({
  name: 'indent',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element: HTMLElement) => {
              const level = Number(element.getAttribute('data-indent'));
              return Number.isFinite(level) ? Math.min(Math.max(level, 0), MAX_INDENT_LEVEL) : 0;
            },
            renderHTML: (attributes: Record<string, any>) => {
              const level = Number(attributes.indent) || 0;
              if (!level) return {};
              return {
                'data-indent': String(level),
                style: `text-indent: ${level * 2}em`,
              };
            },
          },
        },
      },
    ];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const editor = this.editor;
        // 列表里：Tab 下沉一级列表
        if (editor.isActive('listItem')) {
          return editor.commands.sinkListItem('listItem');
        }
        // 已到上限也要拦截，避免焦点跳离编辑器
        applyIndent(editor, 1);
        return true;
      },
      'Shift-Tab': () => {
        const editor = this.editor;
        // 列表里：Shift+Tab 上提一级列表
        if (editor.isActive('listItem')) {
          return editor.commands.liftListItem('listItem');
        }
        applyIndent(editor, -1);
        return true;
      },
    };
  },
});

export default Indent;
