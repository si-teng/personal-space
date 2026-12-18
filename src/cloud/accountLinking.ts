import { cloud } from './client';

/**
 * 账号绑定（应用级实现）。
 *
 * 平台 SDK 不提供身份绑定能力（没有 linkIdentity 之类接口），因此这里用一张
 * account_links 表 + SECURITY DEFINER 函数把「微信账号」挂到「手机号账号」名下：
 * 之后该微信账号读写 app_records / 云存储时，都按被绑定的主账号归属解析。
 *
 * 安全约束：
 * - 绑定码由已登录的主账号生成，6 位数字、10 分钟有效、一次性；
 * - 校验与写入都在数据库函数内完成，前端拿不到任何其余账号的信息。
 */

const db = cloud.database as unknown as {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
};

function unwrap(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (Array.isArray(data) && typeof data[0] === 'string') return data[0];
  if (data && typeof data === 'object') {
    const first = Object.values(data as Record<string, unknown>)[0];
    if (typeof first === 'string') return first;
  }
  return null;
}

/** 当前账号实际拥有数据的 uid：已绑定则为主账号 uid，否则为自身 uid。 */
export async function fetchOwnerUid(): Promise<string | null> {
  try {
    const { data, error } = await db.rpc('current_owner');
    if (error) return null;
    return unwrap(data);
  } catch {
    return null;
  }
}

/** 当前账号的微信绑定状态：primary=主账号已绑定，linked=当前即为被绑定的微信账号，none=未绑定。 */
export type LinkStatus = 'primary' | 'linked' | 'none';

export async function fetchLinkStatus(): Promise<LinkStatus | null> {
  try {
    const { data, error } = await db.rpc('link_status');
    if (error) return null;
    const status = unwrap(data);
    return status === 'primary' || status === 'linked' || status === 'none' ? status : null;
  } catch {
    return null;
  }
}

/** 解除当前账号的微信绑定（主账号解绑会释放微信账号，微信账号解绑会退出共享数据）。 */
export async function unlinkWechat(): Promise<{ ok: boolean; error: string | null }> {
  try {
    const { data, error } = await db.rpc('unlink_account');
    if (error) return { ok: false, error: error.message };
    return { ok: unwrap(data) === 'ok', error: unwrap(data) === 'ok' ? null : '解绑失败，请重试' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '解绑失败' };
  }
}

/** 主账号生成绑定码（6 位，10 分钟有效，一次性）。 */
export async function createLinkCode(): Promise<{ code: string | null; error: string | null }> {
  try {
    const { data, error } = await db.rpc('create_link_code');
    if (error) return { code: null, error: error.message };
    return { code: unwrap(data), error: null };
  } catch (error) {
    return { code: null, error: error instanceof Error ? error.message : '生成绑定码失败' };
  }
}

/** 被绑定账号输入绑定码，接入主账号数据。成功后应刷新页面重新加载数据。 */
export async function claimLinkCode(code: string): Promise<{ ok: boolean; error: string | null }> {
  try {
    const { error } = await db.rpc('claim_link_code', { code_input: code.trim() });
    if (error) return { ok: false, error: error.message };
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '绑定失败' };
  }
}
