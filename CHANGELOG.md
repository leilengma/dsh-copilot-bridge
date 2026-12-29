# Changelog

## 1.2.3

### Fixed

- The bridge defaults to adaptive thinking for Copilot Messages models starting at Claude Sonnet 5.5, Opus 5.5, and Fable 5, so newer numeric versions don’t need individual compatibility updates.

## 1.2.2

### Added

- Open your GitHub Copilot settings from **GitHub Copilot → Account** when signed in. The new button to the left of **Sign out** shows the settings URL for the signed-in host, with **Open** (in the browser), **Copy**, and **Cancel**.

### Fixed

- Claude Sonnet 5.6 requests no longer send disabled thinking, which Copilot rejected with `INVALID_REQUEST`.

## 1.2.1

### Changed

- Install the plugin from npm releases: `dsh plugin --profile desktop add dsh-copilot-bridge` (append `@<version>` to pin a release). `github:` installs of `main` are no longer supported because the repository no longer tracks build output. If you installed from `github:`, run the install command again and restart the app.
- Build release bundles with tsdown instead of a custom esbuild script; the installed plugin is unchanged. `THIRD_PARTY_NOTICES.txt` no longer lists typebox, whose code was never bundled.

## 1.2.0

### Added

- Choose **Efficiency**, **Balance**, or **Intelligence** for Copilot Auto under **GitHub Copilot → Models**. **Provider default** leaves routing unchanged.
- See Copilot credits for each run immediately before **Usage** in the assistant reply's action row on Harness 0.2.2-rc.5. The composer footer shows a separate total for the current chat. Hover over either **Credits** label for the exact reported amount and whether the total is partial or unavailable.

### Fixed

- Model discovery can retry after token lookup throws synchronously instead of repeatedly returning the same failed request.

### Changed

- Separate host sign-in, token refresh, catalog discovery, and model preferences into services with explicit lifecycles. Group host code by authentication, Copilot APIs, and Harness integration.
- Split the Harness LLM adapter into modules for model preparation, transcript conversion, stream execution, and output mapping. Streaming cancellation and the rule to retry a 401 only before the first chunk remain unchanged.

## 1.1.0

### Added

- **Auto** in the **GitHub Copilot Bridge** model picker for eligible accounts. GitHub selects the underlying model based on the prompt, while the session stays on Auto.
- An **Org default** badge for the visible model named in GitHub's managed settings. The badge does not change your Harness default or restrict your choice.

## 1.0.2

### Fixed

- Bundle the three public pi-ai Copilot transports at build time instead of installing pi-ai's full runtime dependency tree. Prepared npm/tarball installs no longer pull in unused `@google/genai` / `protobufjs` build scripts; pnpm approval policy is unchanged.
- Include generated third-party license notices, production-dependency checks and packed-runtime regression coverage for Anthropic Messages, OpenAI Responses and OpenAI Completions.
- Synchronize package, lockfile and bundled client version metadata to `1.0.2`.

## 1.0.1

### Added

- Dedicated **GitHub Copilot Bridge** provider (`copilot-bridge`) with an account-specific live catalog, per-model protocol selection and bridge-owned sign-in credentials. Short-lived access tokens and catalog snapshots stay in host memory.
- Models **Refresh** action, loading and retryable error states that retain the last good rows, and disabled rows with localized **Unsupported protocol** / **Not offered for selection** reasons instead of eye toggles. No static catalog fallback.
- Persistent **Pin / Unpin** controls beside visibility, with pinned models ordered first within the bridge's Models page and Harness picker group. Pinning does not reveal hidden models or change the selected session model.

### Changed

- **Upgrade: sign in again** under **GitHub Copilot → Account** using the device flow. There is **no token import** from the native provider, environment variables or API-key/PAT fields.
- Select models from **GitHub Copilot Bridge** (`copilot-bridge`). Existing sessions on **`github-copilot/*`** require the user's own native provider profile and credential; otherwise the picker shows **Select model**. Sessions are not migrated automatically.
- The native **`github-copilot`** provider, profiles and credentials are **left untouched**. The bridge no longer creates native profiles, supplies native authentication, filters the native picker or attaches guidance to the native provider card.
- Hidden-model choices apply only to `copilot-bridge`. Hidden rows stay restorable and supported hidden models continue to resolve for existing sessions. Bridge sign-out clears only its credential, in-memory tokens/catalog and hidden/pinned-model choices; Enterprise host configuration and native credentials/profiles are retained.

### Fixed

- Use adaptive thinking for supported Claude models, including Opus 5.5 default requests. Validate explicit effort before HTTP while preserving legacy thinking budgets and OpenAI reasoning behavior.
- Prevent credential-bearing provider/discovery errors from reaching clients or logs, and reject cancelled queued sign-in mutations and stale follow-ups.
- Isolate catalog/token/metadata/stream work across account changes and disposal, and refresh cached Harness pickers after bridge catalog/settings changes.

## 1.0.0

### Added

- Dedicated **GitHub Copilot** sidebar entry with a full-page **Account / Models** view and an **Open GitHub Copilot** shortcut in the installed plugin page.
- Theme-aware Copilot artwork and English/Chinese plugin metadata and UI text.
- Automatic native `github-copilot` provider setup after sign-in. Existing settings are preserved; read-only settings, concurrent edits and setup failures keep authentication valid and offer manual guidance and an OAuth-free retry.
- Account credit usage with an accessible progress bar, exact values on hover/focus, provider reset time and manual refresh. Credentials and raw quota responses remain on the host.
- Searchable model management with immediate-save eye toggles, context size, input capabilities, live credit prices, active discounts and informational **Retiring** warnings. Missing metadata is shown as **—**, never guessed.
- Profile-level `hiddenModels` with live hand edits, exact-id matching, automatic pruning and re-filtering after provider refresh. Full model bookkeeping survives restarts so hidden rows remain restorable.

### Changed

- Move sign-in, status, sign-out and GitHub Enterprise host configuration to **GitHub Copilot → Account**. Host configuration is shown only while signed out; Models is available only while signed in.
- Populate Models immediately after provider setup without requiring a chat request. Until the account catalog is discovered, show a labelled full provider catalog; known account catalogs, including an empty one, take precedence.
- Reset hidden-model choices on every sign-out and completed sign-in. Provider configuration is retained on sign-out.

### Fixed

- Remove Copilot models from cached pickers on sign-out, discard discovery responses that finish after logout and restore models after a new sign-in. Other providers are unaffected.
- Filter Harness 0.2.2-rc.5's static picker catalog as well as credential model ids. Refresh cached selectors on credential/configuration changes and restore the original service method on bridge unload.
- Keep hidden models visible in the management table, including when every model is hidden, so they can be restored.

### Removed

- **Breaking:** remove `/copilot-login`, `/copilot-status` and `/copilot-logout`, their composer device-code dialog and command UI hooks. Use **GitHub Copilot → Account** instead.
- Remove the redundant credential/model-picker hint from Account.

## 0.1.0

First release.

- Signs in to GitHub Copilot with the OAuth device flow, on github.com or a GitHub Enterprise host (for example `https://<company>.ghe.com/`). The credential goes to the Harness `github-copilot` route under `llm-pi-ai` / `github-copilot`. For an Enterprise host it also records `enterpriseUrl`.
- **Settings → GitHub Copilot** page with the same sign-in, sign-out and status UI as `@lujianjun19/dsh-llm-github-copilot`.
- **GitHub host** field on that page. **Save** writes `enterpriseUrl` to the profile's `cordis.patch.yml`, and the saved value is shown as the field's placeholder. **Use github.com** clears it. Changing the host cancels a sign-in that is still waiting. A credential issued by a different host is reported.
- Notice on the Models page `github-copilot` card: no API key is needed, so leave the key field empty and click **Apply**.
- `/copilot-login`, `/copilot-status` and `/copilot-logout` commands, with the device-code dialog and a sign-out confirmation.
- Written in TypeScript. Host and client share their request and response types through `src/shared/contract.ts`.
