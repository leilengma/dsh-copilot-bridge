/** Shared Copilot client identity; request-specific headers and Harness attribution stay at call sites. */
export const COPILOT_EDITOR_HEADERS = {
  'Editor-Version': 'vscode/1.107.0',
  'Editor-Plugin-Version': 'copilot-chat/0.35.0',
  'Copilot-Integration-Id': 'vscode-chat',
} as const;

/** Copilot client identification for bridge HTTP requests. */
export const COPILOT_USER_AGENT = 'GitHubCopilotChat/0.35.0';

/** CAPI version that advertises the Auto pool and enables POST /auto. */
export const COPILOT_AUTO_API_VERSION = '2026-08-01';
