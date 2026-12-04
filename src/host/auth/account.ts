/** Long-lived GitHub OAuth grant; the exchanged Copilot access token stays in host memory. */
export interface CopilotAccount {
  readonly token: string;
  /** Issuer of the OAuth token; absent for github.com. */
  readonly enterpriseHost?: string | undefined;
}
