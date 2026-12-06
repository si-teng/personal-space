import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk';
import { publicConfig } from './config';

/**
 * 全局唯一的云服务客户端。
 * Auth / Database / Storage 共用此实例；登录后，数据库与存储请求会自动携带当前会话身份。
 */
export const cloud = createWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl,
  publishableKey: publicConfig.publishableKey,
});
