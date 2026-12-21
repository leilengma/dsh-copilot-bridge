window.__ModuleLoader__.load({
	id: "dsh-copilot-bridge",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		let react_jsx_runtime = require("react/jsx-runtime");
		// src/shared/contract.ts
		/**
		* @fileoverview Wire contract between the Host routes and the Web client.
		*
		* Both sides import these types, so a field renamed on one side fails the
		* other side's type check instead of silently reading `undefined`.
		*/
		/** Literal `/api` prefix of the Host routes; registered on the authenticated shared channel. */
		const API_BASE = "/api/copilot-bridge";
		/** Copilot Auto routing preferences; absence preserves GitHub's server default. */
		const COPILOT_AUTO_TIERS = [
			"efficiency",
			"balance",
			"intelligence"
		];
		function isCopilotAutoTier(value) {
			return COPILOT_AUTO_TIERS.some((tier) => tier === value);
		}
		// src/client/i18n.ts
		/** Locale namespace the dictionaries are registered under. */
		const LOCALE_NS = "copilot-bridge";
		/** Built-in translations registered with the Harness locale service. */
		const DICTIONARIES = {
			en: {
				nav: "GitHub Copilot",
				title: "GitHub Copilot",
				intro: "Sign in with the GitHub OAuth device flow, on github.com or your GitHub Enterprise host. GitHub Copilot Bridge stores its own OAuth credential, refreshes short-lived Copilot tokens in host memory and discovers your account’s live model catalog.",
				bridgeProviderTitle: "GitHub Copilot Bridge (copilot-bridge)",
				bridgeProviderNotice: "This plugin manages only copilot-bridge. The native github-copilot provider, profiles and credentials are left untouched.",
				bridgeMigrationNotice: "After upgrading, sign in again using the device flow; existing tokens are not imported. Sessions using github-copilot/* require your own native provider profile; otherwise select a GitHub Copilot Bridge model.",
				signedIn: "Signed in",
				pending: "Waiting for GitHub authorization",
				signedOut: "Signed out",
				signIn: "Sign in to GitHub Copilot",
				requesting: "Requesting…",
				waiting: "Waiting for authorization…",
				signOut: "Sign out",
				processing: "Processing…",
				refresh: "Refresh status",
				pendingIntro: "Open the GitHub device page and enter this code:",
				deviceCode: "Device code",
				copyCode: "Copy code",
				copied: "Copied",
				pendingHint: "This page updates automatically after authorization. You never need to paste a token here.",
				signedInAt: "Signed in at {host}.",
				creditsShort: "Credits: {amount}",
				sessionCredits: "Session Copilot credits: {amount}",
				sessionCreditsPartial: "Session Copilot credits: {amount} (partial)",
				sessionCreditsUnavailable: "Session Copilot credits unavailable",
				replyCredits: "Run Copilot credits: {amount}",
				replyCreditsPartial: "Run Copilot credits: {amount} (partial)",
				replyCreditsUnavailable: "Run Copilot credits unavailable",
				usageTitle: "Account usage",
				usageCredits: "Credits",
				usageRequests: "Premium requests",
				usagePercent: "{value}% used",
				usageExact: "{used} / {total} used",
				usageUnlimited: "Unlimited",
				usageUnavailable: "Usage unavailable. Try refreshing.",
				usageLoading: "Loading usage…",
				usageRefresh: "Refresh usage",
				usageReset: "Resets {date}",
				hiddenModelsTitle: "Model visibility",
				accountTab: "Account",
				modelsTab: "Models",
				openPage: "Open GitHub Copilot",
				openPageHint: "Manage your account and models in the full-page GitHub Copilot view from the left sidebar.",
				loadingAccount: "Loading account…",
				searchModels: "Search models…",
				loadingModels: "Loading models…",
				refreshModels: "Refresh",
				modelCatalogError: "Could not refresh models. Try again.",
				modelsSignIn: "Sign in under Plugins → GitHub Copilot → Account to manage model visibility.",
				noAvailableModels: "No models are available to this account.",
				visibility: "Visible",
				modelActions: "Visible / Pin",
				pinModel: "Pin model {id}",
				unpinModel: "Unpin model {id}",
				modelName: "Name",
				autoOptimizeFor: "Auto: Optimize for",
				autoTierDefault: "Provider default",
				autoTier_efficiency: "Efficiency",
				autoTier_balance: "Balance",
				autoTier_intelligence: "Intelligence",
				autoTierHint: "Efficiency prioritizes lower cost, Balance weighs cost, quality, and latency, and Intelligence prioritizes quality. Applies to Auto in this profile.",
				contextSize: "Context size",
				capabilities: "Capabilities",
				modelCost: "Cost (Credits per 1M tokens)",
				modelMetadataNote: "— means unavailable metadata, not zero cost. Metadata comes from the live Copilot catalog.",
				priceInput: "In: {amount}",
				priceOutput: "Out: {amount}",
				priceCacheRead: "Cache Read: {amount}",
				priceCacheWrite: "Cache Write: {amount}",
				defaultPricing: "Provider-reported default-context prices. No additional promotion discount is applied here.",
				longContextPricing: "Long-context prices",
				aboveContextPricing: "Prices above {context} tokens",
				retiring: "Retiring",
				modelDiscount: "{percent}% off",
				promotionEnds: "Offer ends: {date}",
				textInput: "Text",
				vision: "Vision",
				audioInput: "Audio",
				videoInput: "Video",
				showModel: "Show {id}",
				retry: "Retry",
				modelCounts: "{available} models, {hidden} hidden",
				modelUnsupportedProtocol: "Unsupported protocol",
				modelNotOffered: "Not offered for selection",
				modelsShowing: ", showing {shown}",
				filterModels: "Filter models",
				clearModelFilter: "Clear model filter",
				hideModel: "Hide {id}",
				noMatchingModels: "No matching models",
				hiddenModelsReadOnly: "This profile cannot save settings from here (no settings service or profile entry). Set hiddenModels, pinnedModels, and autoTier in the profile's cordis.patch.yml instead.",
				hiddenModelsWarning: "Hidden models are removed from the picker, but remain available to sessions already using them.",
				pluginVersion: "Plugin version:",
				hostTitle: "GitHub host",
				hostIntro: "Sign-in targets {host}. Enter your GitHub Enterprise URL (for example https://<company>.ghe.com/) to sign in there instead. The value is saved in this profile's configuration file.",
				hostLabel: "GitHub Enterprise URL",
				hostPlaceholder: "https://<company>.ghe.com/",
				saveHost: "Save",
				saving: "Saving…",
				resetHost: "Use github.com",
				hostSaved: "Saved. Sign-in now targets {host}.",
				hostMismatch: "The stored credential was issued by {signedIn}, but the configured host is {host}. Sign out and sign in again to switch.",
				hostReadOnly: "This profile cannot save settings from here (no settings service or profile entry). Set enterpriseUrl in the profile's cordis.patch.yml instead.",
				openGitHub: "Open GitHub",
				close: "Close",
				logoutConfirmTitle: "Sign out of GitHub Copilot?",
				logoutConfirmDescription: "This removes the bridge’s OAuth credential, clears its in-memory tokens and catalog, and resets hidden and pinned models. Enterprise host configuration and native github-copilot profiles and credentials are kept.",
				logoutAcknowledge: "I understand and want to sign out of GitHub Copilot",
				cancel: "Cancel",
				logoutConfirm: "Sign out"
			},
			zh: {
				nav: "GitHub Copilot",
				title: "GitHub Copilot",
				intro: "通过 GitHub OAuth 设备码登录 github.com 或你的 GitHub Enterprise 主机。GitHub Copilot Bridge 保存独立的 OAuth 凭据，在主机内存中刷新短期 Copilot token，并发现当前账号的实时模型列表。",
				bridgeProviderTitle: "GitHub Copilot Bridge（copilot-bridge）",
				bridgeProviderNotice: "此插件仅管理 copilot-bridge，不会修改原生 github-copilot 提供方、配置档或凭据。",
				bridgeMigrationNotice: "升级后请通过设备码流程重新登录；不会导入现有 token。使用 github-copilot/* 的会话需要你自己的原生提供方配置档，否则请选择 GitHub Copilot Bridge 模型。",
				signedIn: "已登录",
				pending: "等待 GitHub 授权",
				signedOut: "未登录",
				signIn: "登录 GitHub Copilot",
				requesting: "正在请求…",
				waiting: "等待授权…",
				signOut: "退出登录",
				processing: "处理中…",
				refresh: "刷新状态",
				pendingIntro: "请打开 GitHub 设备登录页面，然后输入下面的设备码：",
				deviceCode: "设备码",
				copyCode: "复制设备码",
				copied: "已复制",
				pendingHint: "完成授权后本页会自动更新；无需在此粘贴任何 token。",
				signedInAt: "已在 {host} 登录。",
				creditsShort: "积分：{amount}",
				sessionCredits: "本会话 Copilot 积分：{amount}",
				sessionCreditsPartial: "本会话 Copilot 积分：{amount}（部分）",
				sessionCreditsUnavailable: "本会话 Copilot 积分不可用",
				replyCredits: "本次运行 Copilot 积分：{amount}",
				replyCreditsPartial: "本次运行 Copilot 积分：{amount}（部分）",
				replyCreditsUnavailable: "本次运行 Copilot 积分不可用",
				usageTitle: "账号用量",
				usageCredits: "积分",
				usageRequests: "高级请求",
				usagePercent: "已使用 {value}%",
				usageExact: "已使用 {used} / {total}",
				usageUnlimited: "无限制",
				usageUnavailable: "用量暂不可用，请尝试刷新。",
				usageLoading: "正在加载用量…",
				usageRefresh: "刷新用量",
				usageReset: "于 {date} 重置",
				hiddenModelsTitle: "模型可见性",
				accountTab: "账号",
				modelsTab: "模型",
				openPage: "打开 GitHub Copilot",
				openPageHint: "从左侧栏打开 GitHub Copilot 全页面视图，管理账号和模型。",
				loadingAccount: "正在加载账号…",
				searchModels: "搜索模型…",
				loadingModels: "正在加载模型…",
				refreshModels: "刷新",
				modelCatalogError: "无法刷新模型，请重试。",
				modelsSignIn: "请先在 插件 → GitHub Copilot → 账号 中登录，再管理模型可见性。",
				noAvailableModels: "此账号没有可用模型。",
				visibility: "可见",
				modelActions: "可见 / 置顶",
				pinModel: "置顶模型 {id}",
				unpinModel: "取消置顶模型 {id}",
				modelName: "名称",
				autoOptimizeFor: "自动选型：优化目标",
				autoTierDefault: "提供商默认设置",
				autoTier_efficiency: "效率",
				autoTier_balance: "平衡",
				autoTier_intelligence: "智能",
				autoTierHint: "效率优先降低费用，平衡兼顾费用、质量和延迟，智能优先保证质量。适用于此配置档中的自动选型。",
				contextSize: "上下文大小",
				capabilities: "能力",
				modelCost: "费用（积分 / 百万 token）",
				modelMetadataNote: "— 表示元数据不可用，不代表免费。元数据来自 Copilot 实时模型列表。",
				priceInput: "输入：{amount}",
				priceOutput: "输出：{amount}",
				priceCacheRead: "缓存读取：{amount}",
				priceCacheWrite: "缓存写入：{amount}",
				defaultPricing: "提供商报告的默认上下文价格，此处不会额外叠加促销折扣。",
				longContextPricing: "长上下文价格",
				aboveContextPricing: "超过 {context} token 的价格",
				retiring: "即将停用",
				modelDiscount: "优惠 {percent}%",
				promotionEnds: "优惠结束：{date}",
				textInput: "文本",
				vision: "视觉",
				audioInput: "音频",
				videoInput: "视频",
				showModel: "显示 {id}",
				retry: "重试",
				modelCounts: "{available} 个模型，{hidden} 个已隐藏",
				modelUnsupportedProtocol: "不支持的协议",
				modelNotOffered: "不可供选择",
				modelsShowing: "，显示 {shown} 个",
				filterModels: "筛选模型",
				clearModelFilter: "清除模型筛选",
				hideModel: "隐藏 {id}",
				noMatchingModels: "没有匹配的模型",
				hiddenModelsReadOnly: "此配置档无法在这里保存设置（缺少设置服务或配置条目）。请在配置档的 cordis.patch.yml 中设置 hiddenModels 和 pinnedModels。",
				hiddenModelsWarning: "隐藏的模型不会出现在选择器中，但已使用它们的会话仍可继续使用。",
				pluginVersion: "插件版本：",
				hostTitle: "GitHub 主机",
				hostIntro: "当前登录目标为 {host}。输入你的 GitHub Enterprise 地址（例如 https://<company>.ghe.com/）即可改为在该主机登录。该值保存在此配置档的配置文件中。",
				hostLabel: "GitHub Enterprise 地址",
				hostPlaceholder: "https://<company>.ghe.com/",
				saveHost: "保存",
				saving: "正在保存…",
				resetHost: "使用 github.com",
				hostSaved: "已保存。登录目标现为 {host}。",
				hostMismatch: "已保存的凭据来自 {signedIn}，但当前配置的主机是 {host}。请退出并重新登录以切换。",
				hostReadOnly: "此配置档无法在这里保存设置（缺少设置服务或配置条目）。请在配置档的 cordis.patch.yml 中设置 enterpriseUrl。",
				openGitHub: "打开 GitHub",
				close: "关闭",
				logoutConfirmTitle: "确认退出 GitHub Copilot？",
				logoutConfirmDescription: "退出后将删除 Bridge 的 OAuth 凭据、清空内存中的 token 和模型列表，并重置隐藏和置顶模型。Enterprise 主机配置以及原生 github-copilot 配置档和凭据均会保留。",
				logoutAcknowledge: "我确认要退出 GitHub Copilot",
				cancel: "取消",
				logoutConfirm: "退出登录"
			}
		};
		let runtime;
		/** Bind the Harness locale runtime; called once from `apply`. */
		function bindLocale(locale) {
			runtime = locale;
		}
		function activeLocale() {
			return runtime?.getSnapshot().active === "zh" ? "zh" : "en";
		}
		/** Localized text with `{name}` placeholders filled; unknown locales fall back to English. */
		function text(key, params) {
			const template = DICTIONARIES[activeLocale()][key];
			if (params === void 0) return template;
			return template.replace(/\{([^}]+)\}/g, (match, name) => name in params ? String(params[name]) : match);
		}
		function subscribe(listener) {
			return runtime?.subscribe(listener) ?? (() => {});
		}
		function revision() {
			return runtime?.getSnapshot().revision ?? 0;
		}
		/** Re-render the calling component when the active locale changes. */
		function useLocaleRevision() {
			(0, react.useSyncExternalStore)(subscribe, revision, () => 0);
		}
		// assets/github-copilot.svg
		var github_copilot_default = "data:image/svg+xml,<svg xmlns=\"http://www.w3.org/2000/svg\" fill=\"%23000\" fill-rule=\"evenodd\" viewBox=\"0 2.5 24 19\">%0A  <!-- Supplied Copilot artwork: black for light mode, white for dark mode.%0A       Embedded SVG media queries follow the host img's inherited color-scheme. -->%0A  <style>@media (prefers-color-scheme: dark) { svg { fill: %23fff; } }</style>%0A  <path d=\"M19.245 5.364c1.322 1.36 1.877 3.216 2.11 5.817.622 0 1.2.135 1.592.654l.73.964c.21.278.323.61.323.955v2.62c0 .339-.173.669-.453.868C20.239 19.602 16.157 21.5 12 21.5c-4.6 0-9.205-2.583-11.547-4.258-.28-.2-.452-.53-.453-.868v-2.62c0-.345.113-.679.321-.956l.73-.963c.392-.517.974-.654 1.593-.654l.029-.297c.25-2.446.81-4.213 2.082-5.52 2.461-2.54 5.71-2.851 7.146-2.864h.198c1.436.013 4.685.323 7.146 2.864zm-7.244 4.328c-.284 0-.613.016-.962.05-.123.447-.305.85-.57 1.108-1.05 1.023-2.316 1.18-2.994 1.18-.638 0-1.306-.13-1.851-.464-.516.165-1.012.403-1.044.996a65.882 65.882 0 00-.063 2.884l-.002.48c-.002.563-.005 1.126-.013 1.69.002.326.204.63.51.765 2.482 1.102 4.83 1.657 6.99 1.657 2.156 0 4.504-.555 6.985-1.657a.854.854 0 00.51-.766c.03-1.682.006-3.372-.076-5.053-.031-.596-.528-.83-1.046-.996-.546.333-1.212.464-1.85.464-.677 0-1.942-.157-2.993-1.18-.266-.258-.447-.661-.57-1.108-.32-.032-.64-.049-.96-.05zm-2.525 4.013c.539 0 .976.426.976.95v1.753c0 .525-.437.95-.976.95a.964.964 0 01-.976-.95v-1.752c0-.525.437-.951.976-.951zm5 0c.539 0 .976.426.976.95v1.753c0 .525-.437.95-.976.95a.964.964 0 01-.976-.95v-1.752c0-.525.437-.951.976-.951zM7.635 5.087c-1.05.102-1.935.438-2.385.906-.975 1.037-.765 3.668-.21 4.224.405.394 1.17.657 1.995.657h.09c.649-.013 1.785-.176 2.73-1.11.435-.41.705-1.433.675-2.47-.03-.834-.27-1.52-.63-1.813-.39-.336-1.275-.482-2.265-.394zm6.465.394c-.36.292-.6.98-.63 1.813-.03 1.037.24 2.06.675 2.47.968.957 2.136 1.104 2.776 1.11h.044c.825 0 1.59-.263 1.995-.657.555-.556.765-3.187-.21-4.224-.45-.468-1.335-.804-2.385-.906-.99-.088-1.875.058-2.265.394zM12 7.615c-.24 0-.525.015-.84.044.03.16.045.336.06.526l-.001.159a2.94 2.94 0 01-.014.25c.225-.022.425-.027.612-.028h.366c.187 0 .387.006.612.028-.015-.146-.015-.277-.015-.409.015-.19.03-.365.06-.526a9.29 9.29 0 00-.84-.044z\"/>%0A</svg>%0A";
		// src/client/api.ts
		async function call(path, init = {}) {
			const response = await fetch(`${API_BASE}${path}`, {
				...init,
				headers: {
					accept: "application/json",
					...init.body === void 0 ? {} : { "content-type": "application/json" }
				},
				cache: "no-store"
			});
			let payload;
			try {
				payload = await response.json();
			} catch {
				throw new Error(`GitHub Copilot request failed (HTTP ${response.status})`);
			}
			if (!payload.ok) throw new Error(payload.error);
			if (!response.ok) throw new Error(`GitHub Copilot request failed (HTTP ${response.status})`);
			return payload.value;
		}
		/** Typed client for the Host routes in `src/host/index.ts`. */
		const api = {
			status: () => call("/status"),
			models: () => call("/models"),
			refreshModels: () => call("/models/refresh", { method: "POST" }),
			usage: () => call("/usage"),
			login: () => call("/login", { method: "POST" }),
			logout: () => call("/logout", { method: "POST" }),
			setHiddenModels(hiddenModels) {
				return call("/hidden-models", {
					method: "POST",
					body: JSON.stringify({ hiddenModels })
				});
			},
			setAutoTier(autoTier) {
				return call("/auto-tier", {
					method: "POST",
					body: JSON.stringify({ autoTier })
				});
			},
			setPinnedModels(pinnedModels) {
				return call("/pinned-models", {
					method: "POST",
					body: JSON.stringify({ pinnedModels })
				});
			},
			setEnterpriseUrl(enterpriseUrl) {
				return call("/enterprise-url", {
					method: "POST",
					body: JSON.stringify({ enterpriseUrl })
				});
			}
		};
		function errorMessage(error) {
			return error instanceof Error ? error.message : String(error);
		}
		// src/client/promotion-expiry.ts
		/** Determine whether the discount should still be displayed at the given time. */
		function promotionActive(promotion, now = Date.now()) {
			return promotion.endsAt === void 0 || Date.parse(promotion.endsAt) > now;
		}
		/** Refresh only at an expiry boundary; do not poll or let a far-future date overflow setTimeout. */
		function watchPromotionExpiry(models, expired) {
			let timer;
			const schedule = () => {
				const now = Date.now();
				const dates = models.flatMap((model) => model.promotion?.endsAt ? [Date.parse(model.promotion.endsAt)] : []).filter((date) => date > now);
				if (!dates.length) return;
				timer = setTimeout(() => {
					expired();
					schedule();
				}, Math.min(Math.min(...dates) - now, 0x7fffffff));
			};
			expired();
			schedule();
			return () => {
				if (timer !== void 0) clearTimeout(timer);
			};
		}
		// src/client/model-styles.ts
		/** Dense, full-width management table using the host's semantic theme tokens. */
		const modelCss = {
			page: {
				display: "flex",
				flexDirection: "column",
				gap: 16,
				minWidth: 0,
				paddingBottom: 24
			},
			toolbar: {
				display: "flex",
				alignItems: "center",
				flexWrap: "wrap",
				gap: 12
			},
			search: {
				display: "grid",
				gridTemplateColumns: "18px minmax(0, 1fr)",
				alignItems: "center",
				gap: 8,
				flex: "1 1 240px",
				minWidth: 0
			},
			counts: {
				margin: 0,
				color: "var(--dsw-alias-label-secondary)",
				fontSize: 13,
				fontVariantNumeric: "tabular-nums"
			},
			viewport: {
				overflow: "auto",
				maxHeight: "65vh",
				border: "1px solid var(--dsw-alias-border-l2)",
				borderRadius: 8
			},
			table: {
				width: "100%",
				minWidth: 680,
				borderCollapse: "collapse",
				textAlign: "left",
				fontSize: 14,
				color: "var(--dsw-alias-label-primary)"
			},
			heading: {
				position: "sticky",
				top: 0,
				zIndex: 1,
				padding: "12px 16px",
				background: "var(--dsw-alias-bg-layer-1)",
				fontSize: 13,
				fontWeight: 600,
				color: "var(--dsw-alias-label-secondary)",
				whiteSpace: "nowrap"
			},
			cell: {
				padding: "8px 16px",
				borderTop: "1px solid var(--dsw-alias-border-l2)",
				verticalAlign: "middle"
			},
			eyeCell: {
				padding: "4px 8px",
				width: 92,
				borderTop: "1px solid var(--dsw-alias-border-l2)"
			},
			rowActions: {
				display: "inline-flex",
				gap: 4,
				flexWrap: "nowrap",
				alignItems: "center"
			},
			eye: {
				padding: 8,
				minWidth: 36,
				width: 36,
				height: 36,
				color: "var(--dsw-alias-label-secondary)"
			},
			modelName: {
				fontWeight: 500,
				lineHeight: "22px"
			},
			modelId: {
				fontSize: 12,
				lineHeight: "18px",
				color: "var(--dsw-alias-label-tertiary)",
				overflowWrap: "anywhere"
			},
			numeric: {
				fontVariantNumeric: "tabular-nums",
				whiteSpace: "nowrap"
			},
			badges: {
				display: "flex",
				flexWrap: "wrap",
				gap: 6
			},
			badge: {
				border: "1px solid var(--dsw-alias-border-l2)",
				borderRadius: 4,
				padding: "1px 6px",
				fontSize: 12,
				lineHeight: "18px",
				whiteSpace: "nowrap",
				color: "var(--dsw-alias-label-secondary)"
			},
			empty: {
				padding: 32,
				textAlign: "center",
				color: "var(--dsw-alias-label-secondary)"
			}
		};
		// src/client/hidden-models-card.tsx
		function Eye({ visible }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: "18",
				height: "18",
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.7",
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "12",
						cy: "12",
						r: "3"
					}),
					!visible ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "m3 3 18 18" }) : null
				]
			});
		}
		/** Action glyphs follow the supplied horizontal Pin and diagonal Unpin references. */
		function Pushpin({ pinned }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "18",
				height: "18",
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.7",
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true",
				children: pinned ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "m3 21 6-6m-4-4 6-3 3-5a1 1 0 0 1 2 0l6 6a1 1 0 0 1 0 2l-5 3-3 6-9-9Z" }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2 12h7m0-5v10l6-3 6 3a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1l-6 3H9Z" })
			});
		}
		function contextSize(tokens) {
			return tokens === void 0 ? "—" : tokens >= 1e6 ? `${Number((tokens / 1e6).toFixed(2))}M` : tokens >= 1e3 ? `${Number((tokens / 1e3).toFixed(1))}K` : String(tokens);
		}
		function PriceLine({ prices }) {
			const amount = (value) => value === void 0 ? "—" : new Intl.NumberFormat(void 0, { maximumSignificantDigits: 10 }).format(value);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					display: "flex",
					flexWrap: "wrap",
					gap: "4px 16px",
					fontVariantNumeric: "tabular-nums"
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: text("priceInput", { amount: amount(prices.input) }) }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: text("priceOutput", { amount: amount(prices.output) }) }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: text("priceCacheRead", { amount: amount(prices.cacheRead) }) }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: text("priceCacheWrite", { amount: amount(prices.cacheWrite) }) })
				]
			});
		}
		function MetadataBadge({ label, details }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", {
				style: { maxWidth: "100%" },
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("summary", {
					style: {
						...modelCss.badge,
						cursor: "pointer"
					},
					title: details,
					children: label
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: {
						...modelCss.modelId,
						whiteSpace: "pre-line",
						maxWidth: 360
					},
					children: details
				})]
			});
		}
		/** All account models stay in this table, including hidden rows, so toggling is reversible. */
		function ModelsTable({ status, models, busy, onSave, onSavePins }) {
			useLocaleRevision();
			const [filter, setFilter] = (0, react.useState)("");
			const [, refreshPromotion] = (0, react.useState)(0);
			(0, react.useEffect)(() => watchPromotionExpiry(models, () => refreshPromotion((value) => value + 1)), [models]);
			const hidden = status.hiddenModels ?? [];
			const pinned = status.pinnedModels ?? [];
			const query = filter.trim().toLowerCase();
			const shown = models.filter((model) => `${model.name}\n${model.id}`.toLowerCase().includes(query)).sort((a, b) => Number(pinned.includes(b.id)) - Number(pinned.includes(a.id)));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: modelCss.toolbar,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: modelCss.search,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
						width: "18",
						height: "18",
						viewBox: "0 0 24 24",
						fill: "none",
						stroke: "currentColor",
						strokeWidth: "1.7",
						"aria-hidden": "true",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
							cx: "10",
							cy: "10",
							r: "6"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "m15 15 5 5" })]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
						type: "search",
						"aria-label": text("filterModels"),
						placeholder: text("searchModels"),
						value: filter,
						onChange: (event) => setFilter(event.currentTarget.value),
						style: {
							minWidth: 0,
							width: "100%"
						}
					})]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
					role: "status",
					style: modelCss.counts,
					children: [text("modelCounts", {
						available: models.length,
						hidden: hidden.length
					}), query.length > 0 ? text("modelsShowing", { shown: shown.length }) : null]
				})]
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: modelCss.viewport,
				role: "region",
				"aria-label": text("hiddenModelsTitle"),
				tabIndex: 0,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("table", {
					style: modelCss.table,
					"aria-label": text("hiddenModelsTitle"),
					"aria-busy": busy,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
							scope: "col",
							style: {
								...modelCss.heading,
								width: 92
							},
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								title: text("modelActions"),
								children: text("modelActions")
							})
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
							scope: "col",
							style: modelCss.heading,
							children: text("modelName")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
							scope: "col",
							style: modelCss.heading,
							children: text("contextSize")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
							scope: "col",
							style: modelCss.heading,
							children: text("capabilities")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
							scope: "col",
							style: modelCss.heading,
							children: text("modelCost")
						})
					] }) }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tbody", { children: [shown.map((model) => {
						const disabled = model.disabledReason !== void 0;
						const visible = !disabled && !hidden.includes(model.id);
						const label = text(visible ? "hideModel" : "showModel", { id: model.name });
						const isPinned = pinned.includes(model.id);
						const pinLabel = text(isPinned ? "unpinModel" : "pinModel", { id: model.name });
						return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", {
							"aria-disabled": disabled || void 0,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
									style: modelCss.eyeCell,
									children: disabled ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										style: modelCss.rowActions,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
											type: "button",
											variant: "ghost",
											style: modelCss.eye,
											"aria-label": label,
											title: label,
											"aria-pressed": visible,
											disabled: busy || !status.configWritable,
											onClick: () => {
												onSave(visible ? [...hidden, model.id] : hidden.filter((id) => id !== model.id));
											},
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Eye, { visible })
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
											type: "button",
											variant: "ghost",
											style: modelCss.eye,
											"aria-label": pinLabel,
											title: pinLabel,
											"aria-pressed": isPinned,
											disabled: busy || !status.configWritable,
											onClick: () => {
												onSavePins(isPinned ? pinned.filter((id) => id !== model.id) : [...pinned, model.id]);
											},
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Pushpin, { pinned: isPinned })
										})]
									})
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("td", {
									style: modelCss.cell,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											style: {
												...modelCss.badges,
												alignItems: "center"
											},
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													style: {
														...modelCss.modelName,
														color: visible ? void 0 : "var(--dsw-alias-label-tertiary)"
													},
													children: model.name
												}),
												model.retiring ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MetadataBadge, {
													label: text("retiring"),
													details: model.retiring
												}) : null,
												model.promotion && promotionActive(model.promotion) ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MetadataBadge, {
													label: text("modelDiscount", { percent: model.promotion.discountPercent }),
													details: [model.promotion.message, model.promotion.endsAt ? text("promotionEnds", { date: model.promotion.endsAt }) : void 0].filter(Boolean).join("\n") || text("defaultPricing")
												}) : null
											]
										}),
										model.name !== model.id ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											style: modelCss.modelId,
											children: model.id
										}) : null,
										model.disabledReason ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											style: modelCss.modelId,
											children: text(model.disabledReason === "unsupported-protocol" ? "modelUnsupportedProtocol" : "modelNotOffered")
										}) : null
									]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
									style: {
										...modelCss.cell,
										...modelCss.numeric
									},
									children: contextSize(model.contextWindow)
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
									style: modelCss.cell,
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										style: modelCss.badges,
										children: [
											model.inputModalities?.includes("text") ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												style: modelCss.badge,
												children: text("textInput")
											}) : null,
											model.inputModalities?.includes("image") ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												style: modelCss.badge,
												children: text("vision")
											}) : null,
											model.inputModalities?.includes("audio") ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												style: modelCss.badge,
												children: text("audioInput")
											}) : null,
											model.inputModalities?.includes("video") ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												style: modelCss.badge,
												children: text("videoInput")
											}) : null,
											!model.inputModalities?.length ? "—" : null
										]
									})
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("td", {
									style: {
										...modelCss.cell,
										minWidth: 280
									},
									children: [model.pricing ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										title: text("defaultPricing"),
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PriceLine, { prices: model.pricing })
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										title: text("modelMetadataNote"),
										children: "—"
									}), model.longContextPricing ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", {
										style: {
											marginTop: 6,
											fontSize: 12
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("summary", {
											style: { cursor: "pointer" },
											children: model.defaultContextMax === void 0 ? text("longContextPricing") : text("aboveContextPricing", { context: contextSize(model.defaultContextMax) })
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PriceLine, { prices: model.longContextPricing })]
									}) : null]
								})
							]
						}, model.id);
					}), shown.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tr", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", {
						colSpan: 5,
						style: modelCss.empty,
						children: text(models.length === 0 ? "noAvailableModels" : "noMatchingModels")
					}) }) : null] })]
				})
			})] });
		}
		// src/client/store.ts
		/** Create a synchronous subscription store for React external-store hooks. */
		function createStore(initial) {
			let snapshot = initial;
			const listeners = /* @__PURE__ */ new Set();
			return {
				getSnapshot: () => snapshot,
				subscribe(listener) {
					listeners.add(listener);
					return () => {
						listeners.delete(listener);
					};
				},
				set(next) {
					snapshot = next;
					for (const listener of listeners) listener();
				}
			};
		}
		/** Bumped whenever the Host reports a credential change, so status views re-read it. */
		const authRevision = createStore(0);
		/** Signal that views should reread account or model state. */
		function bumpAuthRevision() {
			return authRevision.set(authRevision.getSnapshot() + 1);
		}
		// src/client/styles.ts
		/** Shared appearance tokens for the bridge pages. */
		const css = {
			section: {
				display: "flex",
				flexDirection: "column",
				gap: 16,
				maxWidth: 760,
				paddingBottom: 32
			},
			title: {
				margin: 0,
				fontSize: 22,
				lineHeight: "30px",
				fontWeight: 600,
				color: "var(--dsw-alias-label-primary)"
			},
			subtitle: {
				margin: 0,
				fontSize: 15,
				lineHeight: "22px",
				fontWeight: 600,
				color: "var(--dsw-alias-label-primary)"
			},
			intro: {
				margin: 0,
				fontSize: 14,
				lineHeight: "22px",
				color: "var(--dsw-alias-label-secondary)"
			},
			card: {
				display: "flex",
				flexDirection: "column",
				gap: 16,
				padding: 18,
				border: "1px solid var(--dsw-alias-border-l2)",
				borderRadius: 12,
				background: "var(--dsw-alias-bg-layer-1)"
			},
			row: {
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				gap: 12,
				flexWrap: "wrap"
			},
			status: {
				display: "inline-flex",
				alignItems: "center",
				gap: 8,
				fontSize: 14,
				fontWeight: 500,
				color: "var(--dsw-alias-label-primary)"
			},
			select: {
				minHeight: 36,
				maxWidth: "100%",
				padding: "4px 8px",
				border: "1px solid var(--dsw-alias-border-l2)",
				borderRadius: 8,
				background: "var(--dsw-alias-bg-layer-1)",
				color: "var(--dsw-alias-label-primary)",
				font: "inherit"
			},
			actions: {
				display: "flex",
				alignItems: "center",
				gap: 8,
				flexWrap: "wrap"
			},
			field: {
				display: "flex",
				flexDirection: "column",
				gap: 8
			},
			label: {
				fontSize: 13,
				fontWeight: 500,
				color: "var(--dsw-alias-label-secondary)"
			},
			inputRow: {
				display: "flex",
				alignItems: "center",
				gap: 8,
				flexWrap: "wrap"
			},
			link: {
				color: "var(--dsw-alias-brand-primary)",
				fontSize: 14,
				lineHeight: "22px",
				overflowWrap: "anywhere"
			},
			hint: {
				margin: 0,
				fontSize: 13,
				lineHeight: "20px",
				color: "var(--dsw-alias-label-tertiary)"
			},
			body: {
				margin: 0,
				fontSize: 14,
				lineHeight: "22px",
				color: "var(--dsw-alias-label-primary)"
			},
			error: {
				margin: 0,
				whiteSpace: "pre-wrap",
				color: "var(--dsw-alias-label-error, var(--dsw-alias-state-danger-label))"
			},
			codeRow: {
				display: "flex",
				alignItems: "center",
				gap: 8,
				flexWrap: "wrap"
			},
			code: {
				width: "180px",
				fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
				letterSpacing: "2px",
				fontWeight: 600
			},
			versionLink: { color: "var(--dsw-alias-brand-primary)" },
			modelList: {
				maxHeight: 240,
				overflowY: "auto",
				border: "1px solid var(--dsw-alias-border-l2)",
				borderRadius: 8,
				padding: 8
			},
			modelRow: {
				padding: "6px 4px",
				fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
				fontSize: 13,
				overflowWrap: "anywhere"
			}
		};
		// src/client/models-page.tsx
		/** Catalog view keeps the last good rows visible during discovery and retryable failures. */
		function ModelsDisplay({ catalog, loading, busy, loadError, saveError, onRefresh, onSave, onSavePins, onSaveAutoTier }) {
			useLocaleRevision();
			const autoTierHint = (0, react.useId)();
			const status = catalog?.status;
			const error = loadError ?? (catalog?.state === "error" ? catalog.error ?? text("modelCatalogError") : void 0);
			const discovering = loading || catalog?.state === "loading" && loadError === void 0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				style: modelCss.page,
				"aria-label": text("hiddenModelsTitle"),
				"aria-busy": discovering,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: css.actions,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							type: "button",
							variant: "outline",
							disabled: busy || loading,
							onClick: onRefresh,
							children: text("refreshModels")
						})
					}),
					error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						role: "alert",
						style: css.error,
						children: [
							error,
							" ",
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								type: "button",
								variant: "outline",
								disabled: busy || loading,
								onClick: onRefresh,
								children: text("retry")
							})
						]
					}),
					saveError === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						role: "alert",
						style: css.error,
						children: saveError
					}),
					discovering ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						role: "status",
						style: css.hint,
						children: text("loadingModels")
					}) : null,
					status?.authenticated === false ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: css.body,
						children: text("modelsSignIn")
					}) : null,
					status?.authenticated === true && catalog !== void 0 && (catalog.models.length > 0 || catalog.state === "ready") ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						catalog.models.some(({ id, disabledReason }) => id === "auto" && disabledReason === void 0) ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: css.card,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								style: css.row,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: css.subtitle,
									children: text("autoOptimizeFor")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									style: css.select,
									"aria-describedby": autoTierHint,
									value: status.autoTier ?? "",
									disabled: busy || discovering || !status.configWritable,
									onChange: (event) => {
										const tier = event.currentTarget.value;
										if (tier === "" || isCopilotAutoTier(tier)) onSaveAutoTier(tier);
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "",
										children: text("autoTierDefault")
									}), COPILOT_AUTO_TIERS.map((tier) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: tier,
										children: text(`autoTier_${tier}`)
									}, tier))]
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								id: autoTierHint,
								style: css.hint,
								children: text("autoTierHint")
							})]
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelsTable, {
							status,
							models: catalog.models,
							busy: busy || discovering,
							onSave,
							onSavePins
						}),
						!status.configWritable ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: css.hint,
							children: text("hiddenModelsReadOnly")
						}) : null,
						!!status.hiddenModels?.length ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: css.hint,
							children: text("hiddenModelsWarning")
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: css.hint,
							children: text("modelMetadataNote")
						})
					] }) : null
				]
			});
		}
		/** Mounted only while the signed-in user is viewing the Models tab. */
		function CopilotModelsPage({ onStatusChange }) {
			useLocaleRevision();
			const revision = (0, react.useSyncExternalStore)(authRevision.subscribe, authRevision.getSnapshot, authRevision.getSnapshot);
			const [catalog, setCatalog] = (0, react.useState)();
			const [busy, setBusy] = (0, react.useState)(false);
			const [loading, setLoading] = (0, react.useState)(true);
			const [loadError, setLoadError] = (0, react.useState)();
			const [saveError, setSaveError] = (0, react.useState)();
			const [retry, setRetry] = (0, react.useState)(0);
			const refreshRequested = (0, react.useRef)(false);
			const saving = (0, react.useRef)(false);
			const mounted = (0, react.useRef)(false);
			(0, react.useEffect)(() => {
				mounted.current = true;
				return () => {
					mounted.current = false;
				};
			}, []);
			(0, react.useEffect)(() => {
				if (busy) return;
				let alive = true;
				const current = () => alive && revision === authRevision.getSnapshot();
				setLoading(true);
				setLoadError(void 0);
				const request = refreshRequested.current ? api.refreshModels() : api.models();
				refreshRequested.current = false;
				request.then((value) => {
					if (!current()) return;
					setCatalog(value);
					if (!value.status.authenticated) onStatusChange(value.status);
				}, (cause) => {
					if (current()) setLoadError(errorMessage(cause));
				}).finally(() => {
					if (current()) setLoading(false);
				});
				return () => {
					alive = false;
				};
			}, [
				revision,
				retry,
				busy,
				onStatusChange
			]);
			const save = async (persist) => {
				if (saving.current) return;
				saving.current = true;
				const saveRevision = authRevision.getSnapshot();
				const current = () => mounted.current && saveRevision === authRevision.getSnapshot();
				setBusy(true);
				setSaveError(void 0);
				try {
					const status = await persist();
					if (!current()) return;
					setCatalog((current) => current === void 0 ? current : {
						...current,
						status
					});
					if (!status.authenticated) onStatusChange(status);
				} catch (cause) {
					if (current()) setSaveError(errorMessage(cause));
				} finally {
					saving.current = false;
					if (mounted.current) setBusy(false);
				}
			};
			const refresh = () => {
				if (busy || loading) return;
				refreshRequested.current = true;
				setRetry((value) => value + 1);
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelsDisplay, {
				catalog,
				loading,
				busy,
				loadError,
				saveError,
				onRefresh: refresh,
				onSave: (ids) => save(() => api.setHiddenModels(ids)),
				onSavePins: (ids) => save(() => api.setPinnedModels(ids)),
				onSaveAutoTier: (tier) => save(() => api.setAutoTier(tier))
			});
		}
		// src/client/account-usage.tsx
		/** Display only: no network or authentication work while rendering. */
		function UsageDisplay({ usage, loading, onRefresh }) {
			useLocaleRevision();
			const quota = usage?.state === "available" ? usage : void 0;
			const percent = quota?.percentUsed === void 0 ? void 0 : Math.floor(Math.max(0, Math.min(100, quota.percentUsed)));
			const format = (value) => value.toLocaleString(void 0, { maximumFractionDigits: 3 });
			const exact = quota?.used !== void 0 && quota.total !== void 0 ? text("usageExact", {
				used: format(quota.used),
				total: format(quota.total)
			}) : void 0;
			const label = quota?.unlimited ? text("usageUnlimited") : percent === void 0 ? "—" : text("usagePercent", { value: percent });
			const reset = quota?.reset ? new Intl.DateTimeFormat(void 0, quota.reset.hasTime ? {
				dateStyle: "medium",
				timeStyle: "short"
			} : {
				dateStyle: "medium",
				timeZone: "UTC"
			}).format(new Date(quota.reset.at)) : void 0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				"aria-label": text("usageTitle"),
				"aria-busy": loading,
				style: {
					display: "flex",
					flexDirection: "column",
					gap: 8
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("style", { children: `.copilot-usage-exact{display:none}.copilot-usage-value:hover .copilot-usage-percent,.copilot-usage-value:focus .copilot-usage-percent{display:none}.copilot-usage-value:hover .copilot-usage-exact,.copilot-usage-value:focus .copilot-usage-exact{display:inline}.copilot-usage-value:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px;border-radius:3px}` }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: css.row,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", {
							style: css.body,
							children: quota?.unit === "requests" ? text("usageRequests") : text("usageCredits")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: css.actions,
							children: [reset ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								style: css.hint,
								children: text("usageReset", { date: reset })
							}) : null, /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								type: "button",
								variant: "ghost",
								"aria-label": text("usageRefresh"),
								title: text("usageRefresh"),
								disabled: loading,
								onClick: onRefresh,
								style: { padding: 4 },
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
									width: "16",
									height: "16",
									viewBox: "0 0 24 24",
									fill: "none",
									stroke: "currentColor",
									strokeWidth: "1.7",
									"aria-hidden": "true",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M20 7v5h-5M4 17v-5h5M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 17.9 17" })
								})
							})]
						})]
					}),
					loading || !quota ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						role: "status",
						style: css.hint,
						children: text(loading ? "usageLoading" : "usageUnavailable")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: exact ? "copilot-usage-value" : void 0,
						tabIndex: exact ? 0 : void 0,
						"aria-label": exact ? `${label}; ${exact}` : void 0,
						style: {
							...css.body,
							alignSelf: "flex-start",
							fontVariantNumeric: "tabular-nums"
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: exact ? "copilot-usage-percent" : void 0,
							children: label
						}), exact ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "copilot-usage-exact",
							children: exact
						}) : null]
					}), percent === void 0 || quota.unlimited ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						role: "progressbar",
						"aria-valuenow": percent,
						"aria-valuemin": 0,
						"aria-valuemax": 100,
						"aria-label": text("usageTitle"),
						"aria-valuetext": exact ?? label,
						style: {
							height: 5,
							borderRadius: 4,
							overflow: "hidden",
							background: "var(--dsw-alias-border-l2)"
						},
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { style: {
							width: `${percent}%`,
							height: "100%",
							background: "var(--dsw-alias-brand-primary, #4d9af1)"
						} })
					})] })
				]
			});
		}
		/** Mounted only on the authenticated Account tab. No polling and no persistent quota cache. */
		function AccountUsage({ issuer }) {
			const revision = (0, react.useSyncExternalStore)(authRevision.subscribe, authRevision.getSnapshot, authRevision.getSnapshot);
			const [attempt, setAttempt] = (0, react.useState)(0);
			const [usage, setUsage] = (0, react.useState)();
			const [loading, setLoading] = (0, react.useState)(true);
			(0, react.useEffect)(() => {
				let active = true;
				const current = () => active && revision === authRevision.getSnapshot();
				setUsage(void 0);
				setLoading(true);
				api.usage().then((value) => {
					if (current()) setUsage(value);
				}).catch(() => {
					if (current()) setUsage({ state: "unavailable" });
				}).finally(() => {
					if (current()) setLoading(false);
				});
				return () => {
					active = false;
				};
			}, [
				issuer,
				revision,
				attempt
			]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(UsageDisplay, {
				usage,
				loading,
				onRefresh: () => setAttempt((value) => value + 1)
			});
		}
		// src/client/components.tsx
		/** Render the localized device-flow status for the Account page. */
		function StateLabel({ status }) {
			useLocaleRevision();
			const authenticated = status?.authenticated === true;
			const pending = status?.state === "pending";
			const state = authenticated ? "done" : pending ? "ongoing" : "error";
			const label = authenticated ? text("signedIn") : pending ? text("pending") : text("signedOut");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				style: css.status,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state }), label]
			});
		}
		/** Show the sign-in code with an accessible copy control. */
		function DeviceCodeField({ value, copied, onCopy }) {
			useLocaleRevision();
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: css.field,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: css.label,
					children: text("deviceCode")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: css.codeRow,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
						readOnly: true,
						value,
						"aria-label": text("deviceCode"),
						onFocus: (event) => event.currentTarget.select(),
						style: css.code
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline",
						size: "sm",
						onClick: onCopy,
						children: copied ? text("copied") : text("copyCode")
					})]
				})]
			});
		}
		// src/client/provider-card.tsx
		/** Bridge-owned Account notice; never attached to the user's native provider card. */
		function CopilotProviderCardNotice() {
			useLocaleRevision();
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("aside", {
				role: "note",
				style: css.card,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
						style: css.subtitle,
						children: text("bridgeProviderTitle")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: css.body,
						children: text("bridgeProviderNotice")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: css.hint,
						children: text("bridgeMigrationNotice")
					})
				]
			});
		}
		// src/client/settings-page.tsx
		const REPOSITORY = "https://github.com/leilengma/dsh-copilot-bridge";
		/**
		* Edits the GitHub Enterprise URL saved in the profile's configuration file.
		* The input starts empty; the saved value is shown as its placeholder.
		*/
		function EnterpriseUrlCard({ status, busy, onSave }) {
			useLocaleRevision();
			const [draft, setDraft] = (0, react.useState)("");
			const [saved, setSaved] = (0, react.useState)();
			const saveDraft = async (value) => {
				if (await onSave(value)) {
					setDraft("");
					setSaved(value);
				}
			};
			const writable = status?.configWritable === true;
			const configured = status?.enterpriseUrl ?? "";
			const githubHost = status?.githubHost ?? "github.com";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: css.card,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
						style: css.subtitle,
						children: text("hostTitle")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: css.intro,
						children: text("hostIntro", { host: githubHost })
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
						style: css.field,
						onSubmit: (event) => {
							event.preventDefault();
							if (draft.trim().length > 0) saveDraft(draft);
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							style: css.label,
							htmlFor: "copilot-bridge-enterprise-url",
							children: text("hostLabel")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: css.inputRow,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
									id: "copilot-bridge-enterprise-url",
									type: "url",
									inputMode: "url",
									autoComplete: "off",
									spellCheck: false,
									value: draft,
									placeholder: configured.length > 0 ? configured : text("hostPlaceholder"),
									disabled: busy || !writable,
									onChange: (event) => {
										setDraft(event.currentTarget.value);
										setSaved(void 0);
									},
									style: {
										minWidth: 320,
										flex: "1 1 320px"
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									type: "submit",
									variant: "primary",
									disabled: busy || !writable || draft.trim().length === 0,
									children: busy ? text("saving") : text("saveHost")
								}),
								configured.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									type: "button",
									variant: "outline",
									disabled: busy || !writable,
									onClick: () => {
										saveDraft("");
									},
									children: text("resetHost")
								}) : null
							]
						})]
					}),
					!writable && status !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: css.hint,
						children: text("hostReadOnly")
					}) : null,
					saved !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						role: "status",
						style: css.hint,
						children: text("hostSaved", { host: githubHost })
					}) : null,
					status?.signedInHost !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						role: "status",
						style: css.body,
						children: text("hostMismatch", {
							signedIn: status.signedInHost,
							host: githubHost
						})
					}) : null
				]
			});
		}
		/** Account tab: parent-owned authentication status also gates the Models tab. */
		function CopilotAccount({ status, onStatusChange, active }) {
			useLocaleRevision();
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)();
			const [copied, setCopied] = (0, react.useState)(false);
			const [confirmLogout, setConfirmLogout] = (0, react.useState)(false);
			const [acknowledged, setAcknowledged] = (0, react.useState)(false);
			/** Run one Host action, show its status, and report whether it succeeded. */
			const act = async (action) => {
				setBusy(true);
				setError(void 0);
				try {
					onStatusChange(await action());
					return true;
				} catch (cause) {
					setError(errorMessage(cause));
					return false;
				} finally {
					setBusy(false);
				}
			};
			const refresh = async () => {
				const revision = authRevision.getSnapshot();
				try {
					const value = await api.status();
					if (revision !== authRevision.getSnapshot()) return;
					onStatusChange(value);
					setError(void 0);
				} catch (cause) {
					if (revision === authRevision.getSnapshot()) setError(errorMessage(cause));
				}
			};
			(0, react.useEffect)(() => {
				if (status?.state !== "pending") return;
				setCopied(false);
				const timer = setInterval(() => {
					refresh();
				}, 2e3);
				return () => clearInterval(timer);
			}, [status?.state, status?.userCode]);
			const logout = async () => {
				if (await act(api.logout)) {
					setConfirmLogout(false);
					setAcknowledged(false);
				}
			};
			const copy = async () => {
				if (await (0, _deepseek_ai_dsh_client_ui_primitives.writeClipboard)(status?.userCode ?? "")) setCopied(true);
			};
			const pending = status?.state === "pending";
			const authenticated = status?.authenticated === true;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				style: css.section,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: css.intro,
						children: text("intro")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CopilotProviderCardNotice, {}),
					!authenticated ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(EnterpriseUrlCard, {
						status,
						busy,
						onSave: (value) => act(() => api.setEnterpriseUrl(value))
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: css.card,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								style: css.row,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(StateLabel, { status }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: css.actions,
									children: [authenticated ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
										variant: "outline",
										disabled: busy,
										onClick: () => {
											setAcknowledged(false);
											setConfirmLogout(true);
										},
										children: busy ? text("processing") : text("signOut")
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
										variant: "primary",
										disabled: busy || pending || status === void 0,
										onClick: () => {
											act(api.login);
										},
										children: busy ? text("requesting") : pending ? text("waiting") : text("signIn")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
										variant: "outline",
										disabled: busy,
										onClick: () => {
											refresh();
										},
										children: text("refresh")
									})]
								})]
							}),
							error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								role: "alert",
								style: css.error,
								children: error
							}),
							pending ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: css.body,
									children: text("pendingIntro")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
									href: status.verificationUri,
									target: "_blank",
									rel: "noreferrer",
									style: css.link,
									children: status.verificationUri
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(DeviceCodeField, {
									value: status.userCode ?? "",
									copied,
									onCopy: () => {
										copy();
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: css.hint,
									children: text("pendingHint")
								})
							] }) : null,
							!authenticated && !pending && status?.message !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: css.error,
								children: status.message
							}) : null,
							authenticated ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: css.body,
								children: text("signedInAt", { host: status.signedInHost ?? status.githubHost })
							}), active ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(AccountUsage, { issuer: status.signedInHost ?? status.githubHost }) : null] }) : null
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						style: css.hint,
						children: [
							text("pluginVersion"),
							" ",
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("a", {
								href: `${REPOSITORY}/releases/tag/v1.2.0`,
								target: "_blank",
								rel: "noreferrer",
								style: css.versionLink,
								children: ["dsh-copilot-bridge v", "1.2.0"]
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.RiskConfirmation, {
						open: confirmLogout,
						title: text("logoutConfirmTitle"),
						description: text("logoutConfirmDescription"),
						acknowledgeLabel: text("logoutAcknowledge"),
						cancelLabel: text("cancel"),
						closeLabel: text("close"),
						confirmLabel: text("logoutConfirm"),
						acknowledged,
						disabled: busy,
						onAcknowledgedChange: setAcknowledged,
						onCancel: () => {
							if (!busy) {
								setConfirmLogout(false);
								setAcknowledged(false);
							}
						},
						onConfirm: () => {
							logout();
						}
					})
				]
			});
		}
		// src/client/plugin-page.tsx
		/** Shared Account/Models content within the full-page Copilot panel. */
		function CopilotPluginPage() {
			useLocaleRevision();
			const revision = (0, react.useSyncExternalStore)(authRevision.subscribe, authRevision.getSnapshot, authRevision.getSnapshot);
			const [status, setStatus] = (0, react.useState)();
			const [tab, setTab] = (0, react.useState)("account");
			const [error, setError] = (0, react.useState)();
			const [retry, setRetry] = (0, react.useState)(0);
			const generation = (0, react.useRef)(0);
			const acceptStatus = (0, react.useCallback)((value) => {
				generation.current++;
				setStatus(value);
				setError(void 0);
				if (!value.authenticated) setTab("account");
			}, []);
			(0, react.useEffect)(() => {
				let alive = true;
				const request = ++generation.current;
				api.status().then((value) => {
					if (alive && request === generation.current && revision === authRevision.getSnapshot()) acceptStatus(value);
				}, (cause) => {
					if (alive && request === generation.current && revision === authRevision.getSnapshot()) setError(errorMessage(cause));
				});
				return () => {
					alive = false;
				};
			}, [
				revision,
				retry,
				acceptStatus
			]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				style: {
					display: "flex",
					flexDirection: "column",
					gap: 16
				},
				children: [
					error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						role: "alert",
						style: css.error,
						children: [
							error,
							" ",
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								type: "button",
								variant: "outline",
								onClick: () => setRetry((value) => value + 1),
								children: text("retry")
							})
						]
					}),
					status === void 0 && error === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						role: "status",
						style: css.hint,
						children: text("loadingAccount")
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CopilotPluginTabs, {
						status,
						tab,
						onTabChange: setTab,
						onStatusChange: acceptStatus
					})
				]
			});
		}
		/** Render the available tabs and gate model management on sign-in. */
		function CopilotPluginTabs({ status, tab, onTabChange, onStatusChange }) {
			useLocaleRevision();
			const authenticated = status?.authenticated === true;
			const selected = authenticated ? tab : "account";
			const items = [{
				value: "account",
				label: text("accountTab"),
				id: "copilot-account-tab",
				panelId: "copilot-account-panel"
			}];
			if (authenticated) items.push({
				value: "models",
				label: text("modelsTab"),
				id: "copilot-models-tab",
				panelId: "copilot-models-panel"
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					style: { maxWidth: 320 },
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SegmentedTabs, {
						items,
						value: selected,
						onChange: onTabChange,
						label: text("nav"),
						size: "sm"
					})
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					role: "tabpanel",
					id: "copilot-account-panel",
					"aria-labelledby": "copilot-account-tab",
					hidden: selected !== "account",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CopilotAccount, {
						status,
						onStatusChange,
						active: selected === "account"
					})
				}),
				authenticated ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					role: "tabpanel",
					id: "copilot-models-panel",
					"aria-labelledby": "copilot-models-tab",
					hidden: selected !== "models",
					children: selected === "models" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CopilotModelsPage, { onStatusChange }) : null
				}) : null
			] });
		}
		// src/client/navigation.tsx
		/** Host supplies the size for expanded and collapsed sidebar rows. */
		function CopilotIcon({ size }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
				src: github_copilot_default,
				width: size,
				height: size,
				alt: "",
				"aria-hidden": "true",
				style: {
					display: "block",
					flexShrink: 0
				}
			});
		}
		/** Main-slot occupant: owns scrolling and uses the available center-column width. */
		function CopilotPanel() {
			useLocaleRevision();
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				style: {
					height: "100%",
					minHeight: 0,
					minWidth: 0,
					overflowY: "auto"
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("main", {
					"aria-labelledby": "copilot-page-title",
					style: {
						padding: "24px clamp(16px, 3vw, 40px)",
						display: "flex",
						flexDirection: "column",
						gap: 24
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						style: {
							display: "flex",
							alignItems: "center",
							gap: 12
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CopilotIcon, { size: 28 }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h1", {
							id: "copilot-page-title",
							style: css.title,
							children: text("nav")
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CopilotPluginPage, {})]
				})
			});
		}
		/** Keep bundle configuration discoverable without squeezing a second copy into it. */
		function CopilotShortcut({ onOpen }) {
			useLocaleRevision();
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					display: "flex",
					flexDirection: "column",
					alignItems: "flex-start",
					gap: 12
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					style: css.intro,
					children: text("openPageHint")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					type: "button",
					variant: "outline",
					onClick: onOpen,
					children: text("openPage")
				})]
			});
		}
		// src/shared/run-credits.ts
		const RUN_CREDITS_KEY = "copilotBridgeRunCredits";
		// src/client/credit-badges.tsx
		/**
		* Harness 0.2.2-rc.5 puts assistant actions in a display:contents outlet
		* before Branch and keeps Usage and the clock in the last span. Move only
		* the visual credit label; leave the native controls and their tab order alone.
		*/
		function installReplyCreditsPlacement() {
			const style = document.createElement("style");
			style.textContent = `
    [data-turn-tail] > [data-clock='end']:has(
      > [data-slot='conversation.chat.assistant-actions'] > [data-copilot-bridge-reply-credits]
    ):has(> span:last-child:not([data-slot]) > span:last-child) {
      & > [data-slot='conversation.chat.assistant-actions'] > [data-copilot-bridge-reply-credits] {
        order: 1;
        margin-inline-start: 8px;
      }
      & > span:last-child:not([data-slot]) {
        order: 2;
        margin-left: 0;
      }
    }
  `;
			document.head.append(style);
			return () => style.remove();
		}
		const creditDecimals = 9;
		const creditsFormat = {
			en: {
				compact: new Intl.NumberFormat("en", { maximumFractionDigits: 2 }),
				full: new Intl.NumberFormat("en", { maximumFractionDigits: creditDecimals })
			},
			zh: {
				compact: new Intl.NumberFormat("zh", { maximumFractionDigits: 2 }),
				full: new Intl.NumberFormat("zh", { maximumFractionDigits: creditDecimals })
			}
		};
		function creditLabels(reading, scope) {
			if (reading.kind === "unavailable") return {
				short: text("creditsShort", { amount: "—" }),
				full: text(`${scope}CreditsUnavailable`)
			};
			const format = creditsFormat[activeLocale()];
			const partial = reading.kind === "partial";
			const creditValue = `${reading.nanoAiu}e-${creditDecimals}`;
			const compact = reading.nanoAiu > 0 && reading.nanoAiu < 1e7 ? `<${format.compact.format(.01)}` : format.compact.format(creditValue);
			return {
				short: text("creditsShort", { amount: partial ? `${compact}*` : compact }),
				full: text(partial ? `${scope}CreditsPartial` : `${scope}Credits`, { amount: format.full.format(creditValue) })
			};
		}
		function CreditsBadge({ reading, scope }) {
			useLocaleRevision();
			if (reading === void 0 || reading === null) return null;
			const { short, full } = creditLabels(reading, scope);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				"data-copilot-bridge-reply-credits": scope === "reply" ? "" : void 0,
				style: {
					color: "var(--dsw-alias-label-tertiary, inherit)",
					fontSize: "calc(var(--dsh-content-font-size-secondary, 13px) - 1px)",
					fontVariantNumeric: "tabular-nums",
					lineHeight: scope === "reply" ? "calc(24px + var(--dsh-content-font-delta, 0px))" : "calc(20px + var(--dsh-content-font-delta-secondary, 0px))",
					position: "relative",
					whiteSpace: "nowrap"
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					"aria-hidden": "true",
					title: full,
					children: short
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					role: scope === "session" ? "status" : void 0,
					style: {
						position: "absolute",
						width: 1,
						height: 1,
						overflow: "hidden",
						clipPath: "inset(50%)"
					},
					children: full
				})]
			});
		}
		function SessionCreditsDock({ useProjection }) {
			const reading = useProjection(RUN_CREDITS_KEY, (value) => value?.sessionTotal);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CreditsBadge, {
				reading,
				scope: "session"
			});
		}
		function AssistantRunCredits({ messageId, useProjection }) {
			const reading = useProjection(RUN_CREDITS_KEY, (value) => value?.byMessageId?.[messageId]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CreditsBadge, {
				reading,
				scope: "reply"
			});
		}
		// src/client/index.tsx
		const SECTION_ID = "copilot-bridge";
		const inject = [
			"slots",
			"locale",
			"remote",
			"layout"
		];
		function apply(ctx) {
			bindLocale(ctx.locale);
			ctx.effect(() => ctx.locale.register(LOCALE_NS, DICTIONARIES), `${SECTION_ID}: locale dictionaries`);
			ctx.effect(() => ctx.remote.$on("credentials/reference-updated", bumpAuthRevision), `${SECTION_ID}: refresh account after credential changes`);
			ctx.effect(() => ctx.remote.$on("credentials/record-updated", (ref) => {
				if (ref === "copilot-bridge/github") bumpAuthRevision();
			}), `${SECTION_ID}: refresh discovered models`);
			ctx.effect(() => ctx.remote.$on("llm/models-updated", (provider) => {
				if (provider === "copilot-bridge") bumpAuthRevision();
			}), `${SECTION_ID}: refresh the live catalog after discovery`);
			ctx.slots.inject("main", () => ctx.slots.register({
				name: "main",
				key: SECTION_ID,
				locale: LOCALE_NS
			}, CopilotPanel));
			ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
				name: "sidebar.panellist",
				id: SECTION_ID,
				order: 10,
				label: () => text("nav"),
				locale: LOCALE_NS
			}, CopilotIcon));
			ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
				name: "conversation.composer.dock",
				id: "copilot-bridge-credits"
			}, SessionCreditsDock));
			ctx.effect(installReplyCreditsPlacement, `${SECTION_ID}: reply credit layout`);
			ctx.slots.inject("conversation.chat.assistant-actions", () => ctx.slots.register({
				name: "conversation.chat.assistant-actions",
				id: "copilot-bridge-run-credits",
				order: 100
			}, AssistantRunCredits));
			ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
				name: "plugins.bundle.config",
				key: "dsh-copilot-bridge",
				locale: LOCALE_NS,
				inject: () => ({ onOpen: () => ctx.layout.selectPanel(SECTION_ID) })
			}, CopilotShortcut));
		}
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
