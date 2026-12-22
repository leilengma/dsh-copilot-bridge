import {useSyncExternalStore} from 'react';
import type {LocaleRuntime} from './harness.ts';

/** Locale namespace the dictionaries are registered under. */
export const LOCALE_NS = 'copilot-bridge';

const EN = {
  nav: 'GitHub Copilot',
  title: 'GitHub Copilot',
  intro:
    'Sign in with the GitHub OAuth device flow, on github.com or your GitHub Enterprise host. GitHub Copilot Bridge stores its own OAuth credential, refreshes short-lived Copilot tokens in host memory and discovers your account’s live model catalog.',
  bridgeProviderTitle: 'GitHub Copilot Bridge (copilot-bridge)',
  bridgeProviderNotice:
    'This plugin manages only copilot-bridge. The native github-copilot provider, profiles and credentials are left untouched.',
  bridgeMigrationNotice:
    'After upgrading, sign in again using the device flow; existing tokens are not imported. Sessions using github-copilot/* require your own native provider profile; otherwise select a GitHub Copilot Bridge model.',
  signedIn: 'Signed in',
  pending: 'Waiting for GitHub authorization',
  signedOut: 'Signed out',
  signIn: 'Sign in to GitHub Copilot',
  requesting: 'Requesting…',
  waiting: 'Waiting for authorization…',
  signOut: 'Sign out',
  processing: 'Processing…',
  refresh: 'Refresh status',
  pendingIntro: 'Open the GitHub device page and enter this code:',
  deviceCode: 'Device code',
  copyCode: 'Copy code',
  copied: 'Copied',
  pendingHint:
    'This page updates automatically after authorization. You never need to paste a token here.',
  signedInAt: 'Signed in at {host}.',
  creditsShort: 'Credits: {amount}',
  sessionCredits: 'Session Copilot credits: {amount}',
  sessionCreditsPartial: 'Session Copilot credits: {amount} (partial)',
  sessionCreditsUnavailable: 'Session Copilot credits unavailable',
  replyCredits: 'Run Copilot credits: {amount}',
  replyCreditsPartial: 'Run Copilot credits: {amount} (partial)',
  replyCreditsUnavailable: 'Run Copilot credits unavailable',
  usageTitle: 'Account usage',
  usageCredits: 'Credits',
  usageRequests: 'Premium requests',
  usagePercent: '{value}% used',
  usageExact: '{used} / {total} used',
  usageUnlimited: 'Unlimited',
  usageUnavailable: 'Usage unavailable. Try refreshing.',
  usageLoading: 'Loading usage…',
  usageRefresh: 'Refresh usage',
  usageReset: 'Resets {date}',
  hiddenModelsTitle: 'Model visibility',
  accountTab: 'Account',
  modelsTab: 'Models',
  openPage: 'Open GitHub Copilot',
  openPageHint:
    'Manage your account and models in the full-page GitHub Copilot view from the left sidebar.',
  loadingAccount: 'Loading account…',
  searchModels: 'Search models…',
  loadingModels: 'Loading models…',
  refreshModels: 'Refresh',
  modelCatalogError: 'Could not refresh models. Try again.',
  modelsSignIn:
    'Sign in under Plugins → GitHub Copilot → Account to manage model visibility.',
  noAvailableModels: 'No models are available to this account.',
  visibility: 'Visible',
  modelActions: 'Visible / Pin',
  pinModel: 'Pin model {id}',
  unpinModel: 'Unpin model {id}',
  modelName: 'Name',
  autoOptimizeFor: 'Auto: Optimize for',
  autoTierDefault: 'Provider default',
  autoTier_efficiency: 'Efficiency',
  autoTier_balance: 'Balance',
  autoTier_intelligence: 'Intelligence',
  autoTierHint:
    'Efficiency prioritizes lower cost, Balance weighs cost, quality, and latency, and Intelligence prioritizes quality. Applies to Auto in this profile.',
  contextSize: 'Context size',
  capabilities: 'Capabilities',
  modelCost: 'Cost (Credits per 1M tokens)',
  modelMetadataNote:
    '— means unavailable metadata, not zero cost. Metadata comes from the live Copilot catalog.',
  priceInput: 'In: {amount}',
  priceOutput: 'Out: {amount}',
  priceCacheRead: 'Cache Read: {amount}',
  priceCacheWrite: 'Cache Write: {amount}',
  defaultPricing:
    'Provider-reported default-context prices. No additional promotion discount is applied here.',
  longContextPricing: 'Long-context prices',
  aboveContextPricing: 'Prices above {context} tokens',
  retiring: 'Retiring',
  modelDiscount: '{percent}% off',
  promotionEnds: 'Offer ends: {date}',
  textInput: 'Text',
  vision: 'Vision',
  audioInput: 'Audio',
  videoInput: 'Video',
  showModel: 'Show {id}',
  retry: 'Retry',
  modelCounts: '{available} models, {hidden} hidden',
  modelUnsupportedProtocol: 'Unsupported protocol',
  modelNotOffered: 'Not offered for selection',
  modelsShowing: ', showing {shown}',
  filterModels: 'Filter models',
  clearModelFilter: 'Clear model filter',
  hideModel: 'Hide {id}',
  noMatchingModels: 'No matching models',
  hiddenModelsReadOnly:
    "This profile cannot save settings from here (no settings service or profile entry). Set hiddenModels, pinnedModels, and autoTier in the profile's cordis.patch.yml instead.",
  hiddenModelsWarning:
    'Hidden models are removed from the picker, but remain available to sessions already using them.',
  pluginVersion: 'Plugin version:',
  hostTitle: 'GitHub host',
  hostIntro:
    "Sign-in targets {host}. Enter your GitHub Enterprise URL (for example https://<company>.ghe.com/) to sign in there instead. The value is saved in this profile's configuration file.",
  hostLabel: 'GitHub Enterprise URL',
  hostPlaceholder: 'https://<company>.ghe.com/',
  saveHost: 'Save',
  saving: 'Saving…',
  resetHost: 'Use github.com',
  hostSaved: 'Saved. Sign-in now targets {host}.',
  hostMismatch:
    'The stored credential was issued by {signedIn}, but the configured host is {host}. Sign out and sign in again to switch.',
  hostReadOnly:
    "This profile cannot save settings from here (no settings service or profile entry). Set enterpriseUrl in the profile's cordis.patch.yml instead.",
  openGitHub: 'Open GitHub',
  close: 'Close',
  logoutConfirmTitle: 'Sign out of GitHub Copilot?',
  logoutConfirmDescription:
    'This removes the bridge’s OAuth credential, clears its in-memory tokens and catalog, and resets hidden and pinned models. Enterprise host configuration and native github-copilot profiles and credentials are kept.',
  logoutAcknowledge: 'I understand and want to sign out of GitHub Copilot',
  cancel: 'Cancel',
  logoutConfirm: 'Sign out',
  manageCopilot: 'Manage Copilot settings',
  openExternalTitle: 'Do you want to open the external website?',
  open: 'Open',
  copy: 'Copy',
} as const;

/** Message keys shared by both supported locales. */
export type TextKey = keyof typeof EN;
type Dictionary = Readonly<Record<TextKey, string>>;

const ZH: Dictionary = {
  nav: 'GitHub Copilot',
  title: 'GitHub Copilot',
  intro:
    '通过 GitHub OAuth 设备码登录 github.com 或你的 GitHub Enterprise 主机。GitHub Copilot Bridge 保存独立的 OAuth 凭据，在主机内存中刷新短期 Copilot token，并发现当前账号的实时模型列表。',
  bridgeProviderTitle: 'GitHub Copilot Bridge（copilot-bridge）',
  bridgeProviderNotice:
    '此插件仅管理 copilot-bridge，不会修改原生 github-copilot 提供方、配置档或凭据。',
  bridgeMigrationNotice:
    '升级后请通过设备码流程重新登录；不会导入现有 token。使用 github-copilot/* 的会话需要你自己的原生提供方配置档，否则请选择 GitHub Copilot Bridge 模型。',
  signedIn: '已登录',
  pending: '等待 GitHub 授权',
  signedOut: '未登录',
  signIn: '登录 GitHub Copilot',
  requesting: '正在请求…',
  waiting: '等待授权…',
  signOut: '退出登录',
  processing: '处理中…',
  refresh: '刷新状态',
  pendingIntro: '请打开 GitHub 设备登录页面，然后输入下面的设备码：',
  deviceCode: '设备码',
  copyCode: '复制设备码',
  copied: '已复制',
  pendingHint: '完成授权后本页会自动更新；无需在此粘贴任何 token。',
  signedInAt: '已在 {host} 登录。',
  creditsShort: '积分：{amount}',
  sessionCredits: '本会话 Copilot 积分：{amount}',
  sessionCreditsPartial: '本会话 Copilot 积分：{amount}（部分）',
  sessionCreditsUnavailable: '本会话 Copilot 积分不可用',
  replyCredits: '本次运行 Copilot 积分：{amount}',
  replyCreditsPartial: '本次运行 Copilot 积分：{amount}（部分）',
  replyCreditsUnavailable: '本次运行 Copilot 积分不可用',
  usageTitle: '账号用量',
  usageCredits: '积分',
  usageRequests: '高级请求',
  usagePercent: '已使用 {value}%',
  usageExact: '已使用 {used} / {total}',
  usageUnlimited: '无限制',
  usageUnavailable: '用量暂不可用，请尝试刷新。',
  usageLoading: '正在加载用量…',
  usageRefresh: '刷新用量',
  usageReset: '于 {date} 重置',
  hiddenModelsTitle: '模型可见性',
  accountTab: '账号',
  modelsTab: '模型',
  openPage: '打开 GitHub Copilot',
  openPageHint: '从左侧栏打开 GitHub Copilot 全页面视图，管理账号和模型。',
  loadingAccount: '正在加载账号…',
  searchModels: '搜索模型…',
  loadingModels: '正在加载模型…',
  refreshModels: '刷新',
  modelCatalogError: '无法刷新模型，请重试。',
  modelsSignIn:
    '请先在 插件 → GitHub Copilot → 账号 中登录，再管理模型可见性。',
  noAvailableModels: '此账号没有可用模型。',
  visibility: '可见',
  modelActions: '可见 / 置顶',
  pinModel: '置顶模型 {id}',
  unpinModel: '取消置顶模型 {id}',
  modelName: '名称',
  autoOptimizeFor: '自动选型：优化目标',
  autoTierDefault: '提供商默认设置',
  autoTier_efficiency: '效率',
  autoTier_balance: '平衡',
  autoTier_intelligence: '智能',
  autoTierHint:
    '效率优先降低费用，平衡兼顾费用、质量和延迟，智能优先保证质量。适用于此配置档中的自动选型。',
  contextSize: '上下文大小',
  capabilities: '能力',
  modelCost: '费用（积分 / 百万 token）',
  modelMetadataNote:
    '— 表示元数据不可用，不代表免费。元数据来自 Copilot 实时模型列表。',
  priceInput: '输入：{amount}',
  priceOutput: '输出：{amount}',
  priceCacheRead: '缓存读取：{amount}',
  priceCacheWrite: '缓存写入：{amount}',
  defaultPricing: '提供商报告的默认上下文价格，此处不会额外叠加促销折扣。',
  longContextPricing: '长上下文价格',
  aboveContextPricing: '超过 {context} token 的价格',
  retiring: '即将停用',
  modelDiscount: '优惠 {percent}%',
  promotionEnds: '优惠结束：{date}',
  textInput: '文本',
  vision: '视觉',
  audioInput: '音频',
  videoInput: '视频',
  showModel: '显示 {id}',
  retry: '重试',
  modelCounts: '{available} 个模型，{hidden} 个已隐藏',
  modelUnsupportedProtocol: '不支持的协议',
  modelNotOffered: '不可供选择',
  modelsShowing: '，显示 {shown} 个',
  filterModels: '筛选模型',
  clearModelFilter: '清除模型筛选',
  hideModel: '隐藏 {id}',
  noMatchingModels: '没有匹配的模型',
  hiddenModelsReadOnly:
    '此配置档无法在这里保存设置（缺少设置服务或配置条目）。请在配置档的 cordis.patch.yml 中设置 hiddenModels 和 pinnedModels。',
  hiddenModelsWarning:
    '隐藏的模型不会出现在选择器中，但已使用它们的会话仍可继续使用。',
  pluginVersion: '插件版本：',
  hostTitle: 'GitHub 主机',
  hostIntro:
    '当前登录目标为 {host}。输入你的 GitHub Enterprise 地址（例如 https://<company>.ghe.com/）即可改为在该主机登录。该值保存在此配置档的配置文件中。',
  hostLabel: 'GitHub Enterprise 地址',
  hostPlaceholder: 'https://<company>.ghe.com/',
  saveHost: '保存',
  saving: '正在保存…',
  resetHost: '使用 github.com',
  hostSaved: '已保存。登录目标现为 {host}。',
  hostMismatch:
    '已保存的凭据来自 {signedIn}，但当前配置的主机是 {host}。请退出并重新登录以切换。',
  hostReadOnly:
    '此配置档无法在这里保存设置（缺少设置服务或配置条目）。请在配置档的 cordis.patch.yml 中设置 enterpriseUrl。',
  openGitHub: '打开 GitHub',
  close: '关闭',
  logoutConfirmTitle: '确认退出 GitHub Copilot？',
  logoutConfirmDescription:
    '退出后将删除 Bridge 的 OAuth 凭据、清空内存中的 token 和模型列表，并重置隐藏和置顶模型。Enterprise 主机配置以及原生 github-copilot 配置档和凭据均会保留。',
  logoutAcknowledge: '我确认要退出 GitHub Copilot',
  cancel: '取消',
  logoutConfirm: '退出登录',
  manageCopilot: '管理 Copilot 设置',
  openExternalTitle: '是否打开外部网站？',
  open: '打开',
  copy: '复制',
};

/** Built-in translations registered with the Harness locale service. */
export const DICTIONARIES: Readonly<Record<'en' | 'zh', Dictionary>> = {
  en: EN,
  zh: ZH,
};

let runtime: LocaleRuntime | undefined;

/** Bind the Harness locale runtime; called once from `apply`. */
export function bindLocale(locale: LocaleRuntime): void {
  runtime = locale;
}

export function activeLocale(): 'en' | 'zh' {
  return runtime?.getSnapshot().active === 'zh' ? 'zh' : 'en';
}

/** Localized text with `{name}` placeholders filled; unknown locales fall back to English. */
export function text(
  key: TextKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const template = DICTIONARIES[activeLocale()][key];
  if (params === undefined) {
    return template;
  }
  return template.replace(/\{([^}]+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

function subscribe(listener: () => void) {
  return runtime?.subscribe(listener) ?? (() => {});
}
function revision() {
  return runtime?.getSnapshot().revision ?? 0;
}

/** Re-render the calling component when the active locale changes. */
export function useLocaleRevision(): void {
  useSyncExternalStore(subscribe, revision, () => 0);
}
