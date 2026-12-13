/**
 * 弹窗层级栈。
 *
 * 页面上同时存在多种浮层（详情、图片预览、确认框）。此前每个浮层各自挂
 * window 级 keydown，按一次 Esc 会把它们一起关掉——例如在确认框里按 Esc，
 * 图片预览和详情页同时消失，表现上就是"删个东西窗口没了"。
 * 这里用一个小栈约束：只有栈顶浮层响应 Esc。
 */

const stack: string[] = [];

export function pushModalLayer(id: string): void {
  const index = stack.indexOf(id);
  if (index >= 0) stack.splice(index, 1);
  stack.push(id);
}

export function popModalLayer(id: string): void {
  const index = stack.indexOf(id);
  if (index >= 0) stack.splice(index, 1);
}

export function isTopModalLayer(id: string): boolean {
  return stack.length > 0 && stack[stack.length - 1] === id;
}

export function hasModalLayer(): boolean {
  return stack.length > 0;
}
