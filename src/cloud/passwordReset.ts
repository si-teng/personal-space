import { publicConfig } from './config';

/**
 * 手机号验证码修改密码（首次设置 / 忘记密码重置）。
 *
 * 为什么不用 SDK：平台只提供 `resetPasswordForEmail`（仅邮箱）与
 * `resetPasswordForOld`（需旧密码 sudo）。本应用用手机号验证码登录，
 * 老账号从未设置过密码，两条路都用不了。因此直接调用认证数据面，
 * 走手机号的 PASSWORD_RESET 通道：
 *
 *   1) POST /v1/verification        { phone_number, usage: 'PASSWORD_RESET', target: 'USER' }
 *   2) POST /v1/verification/verify { verification_id, verification_code } → verification_token
 *   3) POST /v1/reset               { phone_number, new_password, verification_token }
 *
 * 三步均不需要登录态：既能给「已登录用户改密」，也能给「登录页忘记密码」用。
 * 手机号必须与注册时一致（E.164 形态 `+86 13800138000`，中间带空格）。
 */

const AUTH_BASE = `${publicConfig.endpoint}/.cloud/auth`;

export const MIN_PASSWORD_LENGTH = 8;

export type PasswordActionError = {
  /** 服务端错误码，便于上层区分「未注册 / 验证码错误 / 频率限制」 */
  code?: string;
  message: string;
};

type ApiResponse<T> = { data: T | null; error: PasswordActionError | null };

/** 把本地 11 位手机号归一成服务端接受的 E.164 形态。 */
export function toE164(localPhone: string): string {
  return `+86 ${localPhone.replace(/\D/g, '').slice(-11)}`;
}

/** 从 `+86 18322986840` 之类的形态里取回 11 位本地号，用于展示或预填。 */
export function toLocalPhone(phone?: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 11 ? digits.slice(-11) : '';
}

/** 中间四位打码，用于只读展示。 */
export function maskPhone(localPhone: string): string {
  return localPhone.length === 11 ? `${localPhone.slice(0, 3)}****${localPhone.slice(-4)}` : localPhone;
}

function friendlyError(code?: string, description?: string): string {
  switch (code) {
    case 'FAILED_PRECONDITION':
      return '该手机号还没有注册，请先在登录页用验证码登录一次';
    case 'NOT_FOUND':
      return '账号不存在，请确认手机号是否正确';
    case 'TOO_MANY_REQUESTS':
    case 'RESOURCE_EXHAUSTED':
      return '操作过于频繁，请稍后再试';
    case 'INVALID_ARGUMENT':
      if (description && /jwt|token/i.test(description)) {
        return '验证码已失效，请重新获取';
      }
      if (description && /code|验证码/i.test(description)) {
        return '验证码不正确，请重新输入';
      }
      return description || '请求参数有误，请检查后重试';
    default:
      break;
  }
  if (description && !/^[a-z_]+$/.test(description)) return description;
  return '操作失败，请稍后重试';
}

async function authPost<T>(path: string, body: Record<string, unknown>): Promise<ApiResponse<T>> {
  let response: Response;
  try {
    response = await fetch(`${AUTH_BASE}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-wb-webapp-access-key': publicConfig.publishableKey,
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { data: null, error: { message: '网络连接失败，请检查网络后重试' } };
  }

  const text = await response.text();
  let payload: any = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error_description: text };
    }
  }

  if (!response.ok) {
    const code = typeof payload?.code === 'string' ? payload.code : undefined;
    return {
      data: null,
      error: { code, message: friendlyError(code, payload?.error_description) },
    };
  }
  return { data: payload as T, error: null };
}

export interface ResetTicket {
  verificationId: string;
}

/**
 * 第一步：向已注册手机号发送「重置密码」验证码。
 *
 * 未注册的手机号会得到 FAILED_PRECONDITION，此时明确提示去注册，
 * 避免用户以为验证码没发出来。
 */
export async function sendResetCode(localPhone: string): Promise<{ ticket: ResetTicket | null; error: PasswordActionError | null }> {
  const result = await authPost<{ verification_id?: string }>('/v1/verification', {
    phone_number: toE164(localPhone),
    usage: 'PASSWORD_RESET',
    target: 'USER',
  });
  if (result.error) return { ticket: null, error: result.error };

  const verificationId = result.data?.verification_id;
  if (!verificationId) {
    return { ticket: null, error: { message: '验证码发送失败，请稍后重试' } };
  }
  return { ticket: { verificationId }, error: null };
}

/**
 * 第二、三步：验码换一次性 token，再用它设置新密码。
 * 成功后服务端只改密码、不建立会话；调用方自行决定是否用新密码登录一次。
 */
export async function applyNewPassword(input: {
  localPhone: string;
  verificationId: string;
  code: string;
  password: string;
}): Promise<PasswordActionError | null> {
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    return { message: `密码至少 ${MIN_PASSWORD_LENGTH} 位` };
  }

  const verified = await authPost<{ verification_token?: string }>('/v1/verification/verify', {
    verification_id: input.verificationId,
    verification_code: input.code.trim(),
  });
  if (verified.error) return verified.error;

  const verificationToken = verified.data?.verification_token;
  if (!verificationToken) {
    return { message: '验证码校验失败，请重新获取' };
  }

  const reset = await authPost<Record<string, unknown>>('/v1/reset', {
    phone_number: toE164(input.localPhone),
    new_password: input.password,
    verification_token: verificationToken,
  });
  if (reset.error) return reset.error;

  return null;
}
