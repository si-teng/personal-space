/**
 * WorkBuddy 云服务公开配置。
 *
 * 取值来自云服务激活时返回的 publicConfig（应用 ID：wbapp_W0v77o8MNXDHiroTUikZT5）。
 * publishableKey 本身不携带任何权限，服务端以 Origin 精确匹配校验，可随前端产物发布。
 * 若后续更换发布域名或重新绑定环境，需要同步更新此处的 endpoint。
 */
export const publicConfig = {
  endpoint: 'https://personal-space-50790.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_W0v77o8MNXDHiroTUikZT5_dSeOM7T9O2ElW7ALnZNhotvIzDwwaQgl',
} as const;
