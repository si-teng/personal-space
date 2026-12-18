import { publicConfig } from './config';

/**
 * 账号敏感操作二次认证（清空数据 / 注销账户）。
 *
 * 复用认证数据面的手机验证码通道：向当前账号绑定的手机号发一条短信验证码，
 * 用户输入后换取一次性 verification_token，以此证明「本人操作」。
 *
 * 与「改密」共用的底层接口，但用途不同：
 * - 改密：POST /v1/verification（usage=PASSWORD_RESET）→ verify → POST /v1/reset
 * - 本模块：发码（无密码语义）→ verify 换 token，token 只用于本次敏感操作的门禁，
 *   不落库、不产生会话。
 *
 * 微信登录、从未设过密码的账号同样适用（只依赖手机号，不依赖密码）。
 */

const AUTH_BASE = `${publicConfig.endpoint}/.cloud/auth`;

export type VerificationError = {
  code?: string;
  message: string;
};

type ApiResponse<T> = { data: T | null; error: VerificationError | null };

/** 把本地 11 位手机号归一成服务端接受的 E.164 形态。 */
export function toE164(localPhone: string): string {
  return `+86 ${localPhone.replace(/\D/g, '').slice(-11)}`;
}

function friendlyError(code?: string, description?: string): string {
  switch (code) {
    case 'FAILED_PRECONDITION':
      return '该手机号还没有注册，请先完成登录';
    case 'NOT_FOUND':
      return '账号不存在，请确认手机号是否正确';
    case 'TOO_MANY_REQUESTS':
    case 'RESOURCE_EXHAUSTED':
      return '操作过于频繁，请稍后再试';
    case 'INVALID_ARGUMENT':
      if (description && /jwt|token/i.test(description)) return '验证码已失效，请重新获取';
      if (description && /code|验证码/i.test(description)) return '验证码不正确，请重新输入';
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
    return { data: null, error: { code, message: friendlyError(code, payload?.error_description) } };
  }
  return { data: payload as T, error: null };
}

export interface VerificationTicket {
  verificationId: string;
}

/** 第一步：向当前账号手机号发送二次认证验证码。 */
export async function sendVerificationCode(
  localPhone: string
): Promise<{ ticket: VerificationTicket | null; error: VerificationError | null }> {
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
 * 第二步：验码，成功即证明本人操作。
 * 返回一次性 verification_token（调用方可据此继续执行清空/注销），
 * 若只做门禁校验，token 用后即弃。
 */
export async function verifyCode(
  verificationId: string,
  code: string
): Promise<{ token: string | null; error: VerificationError | null }> {
  const result = await authPost<{ verification_token?: string }>('/v1/verification/verify', {
    verification_id: verificationId,
    verification_code: code.trim(),
  });
  if (result.error) return { token: null, error: result.error };

  const token = result.data?.verification_token;
  if (!token) return { token: null, error: { message: '验证码校验失败，请重新获取' } };
  return { token, error: null };
}
