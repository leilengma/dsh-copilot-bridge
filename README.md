# dsh-copilot-bridge

**GitHub Copilot Bridge** for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), on github.com **or a GitHub Enterprise host** such as `https://<company>.ghe.com/`.

The plugin registers its own **`copilot-bridge`** provider with your account's live Copilot model catalog. It provides a **GitHub Copilot** sidebar entry with full-page **Account / Models** tabs for device-flow sign-in, account usage and model visibility. Supported live models become available without restarting Harness, signing in again or sending a preliminary chat request.

The bridge stores its GitHub OAuth credential in its own Harness credential record, **`copilot-bridge/github`**. Short-lived Copilot access tokens and the discovered catalog stay in host memory; access tokens are refreshed automatically. The native **`github-copilot`** provider belongs to you: the bridge never creates, modifies, filters or deletes its profiles or credentials.

## Upgrading from the native-provider bridge

- **Sign in again** under **GitHub Copilot → Account** after upgrading. There is **no token import** from `llm-pi-ai/github-copilot`, environment variables or API-key/PAT fields; bridge sign-in uses the GitHub OAuth device flow only.
- Select a model under **GitHub Copilot Bridge** (`copilot-bridge`) in the session's model picker. Existing sessions are not automatically moved to the new provider.
- Sessions using **`github-copilot/*`** keep working only with **your own native provider profile and credential**. If that profile is unavailable, the picker shows **Select model**; choose a bridge model or configure the native provider yourself.
- Existing native profiles and credentials are left untouched, including on bridge sign-out. The bridge no longer manages or supplies authentication to the native provider, which can use another account independently.

## Install

Use the `dsh` CLI that ships with the desktop app:

```sh
alias dsh="'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'"
dsh plugin --profile desktop add github:leilengma/dsh-copilot-bridge
```

Restart the app to load the plugin and its client registrations.

## Use

1. In the Harness sidebar, click **GitHub Copilot** and open **Account**. You can also use **Plugins → Installed → GitHub Copilot → Open GitHub Copilot**. The sidebar, page header and installed plugin card use the supplied Copilot artwork (black in light mode, white in dark mode).
2. If you use GitHub Enterprise, enter your Enterprise URL (for example `https://octocorp.ghe.com/`) under **GitHub host** and click **Save**. For a personal GitHub account, leave **github.com** selected; **Use github.com** clears a saved Enterprise host. Host controls are shown only while signed out.
3. Click **Sign in to GitHub Copilot**, open the device page (`https://<host>/login/device`) and enter the displayed code. The bridge saves its own OAuth credential and discovers the live catalog. No API key, native provider setup or preliminary chat request is needed. The **Account** tab shows usage and **Models** becomes available after sign-in.
4. Open **GitHub Copilot → Models**. The leftmost **eye** button controls whether a supported model appears under **GitHub Copilot Bridge** in the picker: an open eye means visible; a crossed-out eye means hidden. Changes save immediately. Hidden rows stay in the management table, even when every supported model is hidden, so they can be restored.
   Use the **pushpin immediately beside the eye** to **Pin model** (horizontal pin) or **Unpin model** (diagonal pin). Pins save immediately and move models to the top of both this table and the bridge picker, preserving catalog order within each group. Pinning never reveals a hidden model; a hidden pin can be unpinned without showing it. Disabled models have neither toggle.
5. Click **Refresh** to discover the catalog again. Loading is shown inline. Discovery failures show an error and **Retry**; the last good rows and visibility choices are retained. The bridge has **no static catalog fallback**. A successfully discovered empty catalog is shown as empty, not as a loading or fallback list.
6. Select a visible **GitHub Copilot Bridge** model in a new or existing session. Hiding a model removes it from the picker but does **not** prevent sessions already using it from continuing. Other providers with the same model id are unaffected.

Models that cannot be used remain visible as **disabled rows without an eye toggle**: **Unsupported protocol** means none of their advertised endpoints is supported; **Not offered for selection** means Copilot has disabled model selection for that model. They cannot be revealed. Non-chat models and models with no advertised endpoints are omitted. Supported endpoint selection is based on the live descriptor, preferring Anthropic Messages, then OpenAI Responses, then Chat Completions—not on model names.

Search matches model names and ids without changing the saved visibility choices. Counts describe the full displayed catalog, with a shown count while searching. The table includes context size, input capabilities and provider-reported **input/output/cache-read/cache-write credit prices per 1M tokens**, **discount badges** and **Retiring warnings** when available. Expand a badge for its details or long-context prices below the default prices. Promotion discounts are not applied twice; expired promotions are omitted. Retiring models are not automatically hidden.

Missing metadata is shown as **—**, never guessed or treated as zero. Metadata comes from the live catalog; missing prices do not block model management. There are no Add Models or Install Model Providers actions. Authentication, status, sign-out and the Enterprise host live on **Account**, not in chat commands or a separate GitHub Copilot Settings section.

Signing out deletes only the bridge credential, drops its in-memory access tokens and catalog, and unsets `hiddenModels` and `pinnedModels`. The bridge picker empties immediately; Enterprise host configuration is retained. The native `github-copilot` provider and other providers are unaffected. To switch GitHub hosts, sign out, save the new **GitHub host**, then sign in again.

### Copilot Auto

When your signed-in Copilot account advertises a supported Auto model pool, **Auto** appears under **GitHub Copilot Bridge** in the model picker. You can pin or hide it like other bridge models. The bridge sends the latest user prompt and an image-present flag when applicable to GitHub's selector, then sends the conversation to the model GitHub chose. The session remains on **Auto**. Selection runs for each inference request, including requests after a tool call, so the underlying model can change. If routing fails or GitHub selects an incompatible model, retry or choose a concrete model; the bridge does not silently substitute one.

If GitHub reports an organization-managed default and that model is visible in the picker, it gets an **Org default** badge. This is informational: the bridge does not change your Harness default, switch an existing conversation, or lock the choice.

In **GitHub Copilot → Models → Auto: Optimize for**, choose **Efficiency** (lower cost), **Balance** (cost, quality, and latency), or **Intelligence** (quality). The choice is saved for this Harness profile and applies only to Auto. Choose **Provider default** to let GitHub choose the tier as before.

### Thinking compatibility

Reasoning choices come only from the live model's advertised `reasoning_effort` values that pi-ai understands; an unsupported choice is rejected before inference HTTP. Endpoint selection still comes only from `supported_endpoints`, never the model name.

For Messages, the bridge copies **only** `forceAdaptiveThinking` for the exact Copilot IDs verified in pinned pi-ai 1.3.0's `dist/providers/data/github-copilot.json`: `claude-fable-5`, `claude-fable-5.1`, `claude-haiku-5.5`, `claude-opus-4.7`, `claude-opus-4.8`, `claude-opus-5`, `claude-opus-5.5`, `claude-sonnet-4.6`, `claude-sonnet-5`, and `claude-sonnet-5.5`. Explicit advertised efforts use adaptive thinking plus `output_config.effort`, not legacy token budgets. This is a narrow compatibility list, **not** a static catalog fallback or a rule for all Anthropic models. Genuine older models such as Haiku 4.5 retain pi-ai's budget handling.

Opus 5.5, Sonnet 5.5, Fable 5 and Fable 5.1 cannot accept disabled thinking. With no effort selected, their requests explicitly enable adaptive thinking through pi-ai's public `stream` export, **omitting effort** so the server chooses its default (currently medium on Opus 5.5). This also works if no effort choices are advertised: no choice is invented or exposed. Other models retain their supported no-effort/off behavior. Merely setting `forceAdaptiveThinking` on `streamSimple` would not fix the no-effort path: pi-ai 1.3.0 still selects disabled. The bridge does not claim mid-conversation effort, system-message, tool-change or thinking-binding capabilities as a workaround.

Policy sources: Anthropic's [thinking configuration table](https://platform.claude.com/docs/en/build-with-claude/thinking#configuring-thinking), [thinking support and rejected configurations](https://platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting#thinking-support-defaults-and-rejected-configurations-by-model), and [effort defaults](https://platform.claude.com/docs/en/build-with-claude/effort#how-effort-works); pinned pi-ai `dist/api/anthropic-messages.js` (`streamSimple`, `buildParams`) and `dist/api/anthropic-messages.d.ts` (`thinkingEnabled`, `effort`). The reported Opus 5.5 HTTP 400 matches the documented rejection of `thinking.type.disabled`. Recheck these exact-ID policies when deliberately upgrading pi-ai; new IDs are not inferred. Deterministic fake-HTTP tests verify wire requests, not live inference.

### Account usage

While signed in, **Account** shows usage directly beneath **Signed in at …**: percentage used, progress and the provider's reset time. Hover or keyboard-focus the percentage for exact used / total credits (or requests on request-based plans). Unlimited and unavailable quotas are labelled rather than displayed as zero.

The assistant reply's action row shows **Credits** for that run alongside Harness's token usage. It adds the credits GitHub reported across the run's bridge model calls, including calls after tool use. The composer footer keeps a separate session total beside the context meter. Hover either reading for full precision and status. An asterisk marks a partial total (some usage is missing); a dash means no usage was reported. The bridge does not estimate credits from tokens or include calls from other providers or forked-in history.

Usage refreshes when Account opens or credentials change. The **Refresh usage** icon fetches a fresh snapshot; there is no continuous polling. Harness does not currently expose per-response quota headers to plugins, so usage is not live-updated after every model request.

The authenticated `/api/copilot-bridge/usage` route reads `copilot_internal/user` host-side using the bridge's saved issuer and OAuth credential, shared proxy transport, a 5-second timeout and no redirects. Concurrent reads for the same credential are coalesced, but results are not persistently cached. Only allowlisted display fields reach the browser; credential changes invalidate in-flight results. Usage errors do not prevent signing out or changing settings.

## Configuration

**Save** writes values to the profile's own patch file, `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- id: copilot-bridge
  config:
    enterpriseUrl: https://octocorp.ghe.com/
    hiddenModels:
      - mai-code-2
    pinnedModels:
      - mai-code-2-flash
```

You can also edit that file by hand. A blank `enterpriseUrl` or `github.com` means github.com. The host field accepts a full URL or a bare host, and only the hostname is used.

`hiddenModels` applies **only to `copilot-bridge`** and matches **exact, case-sensitive model ids**, not names or patterns. Hand edits take effect live through the Loader's volatile-config notification. Unknown ids are kept while the catalog is unknown; discovery failures do not prune visibility choices. Removing the last hidden id unsets the key. `pinnedModels` uses the same exact-ID, bridge-only matching; hidden pins stay saved but are excluded from the picker until revealed. Removing the last pin unsets its key. Visibility and pin controls are read-only when the settings service or profile entry is unavailable; search still works.

Every sign-out, completed sign-in and configured-host change **unsets `hiddenModels` and `pinnedModels`**, regardless of account identity; choices are not remembered per account. A reset write failure is logged without failing authentication/sign-out. Hidden ids are plugin configuration—not filtering or bookkeeping in a native credential record. Catalog snapshots are memory-only and rediscovered after restart when signed in.

Hiding every supported model removes the bridge group from the picker while leaving the full management table restorable. Existing sessions can still resolve supported hidden models. The bridge never wraps or filters the native provider's model listing.

### Experimental stock adapter (development only)

Set `experimentalStockAdapter: true` in the bridge plugin's `config` to test Responses, Messages, and Auto calls through Harness's stock `PiAiAdapter`. This requires `@deepseek-ai/dsh-llm-pi-ai@0.2.2-rc.5` to be available to the bridge. The candidate accepts text only and is not qualified for live use. On this route, Auto selects once per attempt, sends with the account and endpoint captured at preparation, and fails without falling back if Copilot selects a model outside Responses or Messages. Sign-out, an account change, or a host switch cancels the attempt; routine token refresh does not. Other concrete protocols still use the existing route. Leave the flag unset or set it to `false` to keep the existing behavior for all calls.

## Installation and pnpm build approvals

The published package bundles the reachable Anthropic Messages, OpenAI Responses and OpenAI Completions transports. `@earendil-works/pi-ai` is a **development/build dependency**, not a production dependency: installing the prepared npm package/tarball does not install its unused Google GenAI/protobufjs dependency tree. Third-party license texts are included in `THIRD_PARTY_NOTICES.txt`.

This avoids the bridge's former `@google/genai` / `protobufjs` build-approval prompt without changing pnpm policy, adding `allowBuilds`, or disabling security checks. A profile containing other plugins or earlier undecided builds can still prompt for those packages. Development checkouts intentionally install pi-ai and build tooling; those are not the published production graph. A Git-source installation can also have package-manager preparation requirements; use the prepared npm package/tarball when verifying this production-only behavior.

## Development

Requires Node 24 or newer.

```sh
npm ci
npm run format       # apply the TypeScript formatter after editing
npm run lint         # mechanical TypeScript style rules
npm run check        # formatting, lint, type checking, release build, and tests
git diff --check
```

Handwritten TypeScript in `src/` and `tests/` follows the [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html). Prettier checks layout. ESLint requires braced control flow, prefers `const`, and rejects `var` and explicit `any`. Other conventions, such as meaningful names and when to prefer function declarations, remain part of review. Pull requests to `main` run the same `npm run check` on Node 24. Keep Harness loader exports and third-party interface shapes as required by their consumers. Regenerate `lib/` with the build rather than formatting it by hand.

- `src/host/index.ts`: host plugin entry point. Constructs services and connects them to Harness events.
  - `harness/`: Harness configuration and credential storage, authenticated routes, model preferences and discovery coordination.
  - `harness/llmAdapter/`: start in `bridge-adapter.ts` for model lookup and call preparation. Follow `stream-call.ts` for a prepared request’s retry and cancellation lifecycle, `transcript.ts` for Harness → pi-ai input, and `chunk-mapper.ts` for pi-ai → Harness output.
  - `copilot/`: GitHub device-flow requests, Copilot HTTP transport, the live model catalog, usage, metadata and managed settings.
  - `auth/`: account and login lifecycle, polling and cancellation policy, and in-memory access-token exchange and refresh.
  - `internal/`: host-only subscription helper shared by auth and catalog discovery.
- `src/client/`: sidebar Account/Models view and installed-plugin shortcut, localized device-code sign-in, bridge ownership/migration guidance, refresh/retry, disabled rows and immediate-save visibility/pin controls.
- `src/shared/contract.ts`: safe request/response types shared by the host and client. `GET /api/copilot-bridge/models` and `POST /api/copilot-bridge/models/refresh` return management rows, including hidden and disabled models, plus `state: loading | ready | error` and an optional last error. They never expose credential payloads or raw Copilot responses.
- Discovery feeds the bridge picker, resolution and per-model transport selection from one snapshot. Transports use the public `@earendil-works/pi-ai` exports; the Harness-facing route remains `copilot-bridge`.

`lib/` and `THIRD_PARTY_NOTICES.txt` are committed release artifacts. Run `npm run build` before committing. The build traverses the host bundle's package inputs to retain license/notice texts and fails on a missing license. Public pi-ai transport imports are bundled; Harness modules and `undici` remain external. Dependency upgrades require rebuilding and reviewing the vendored transport code and notices.

For deterministic installed desktop integration, build first and run:

```sh
ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
  scripts/test-installed-harness.cjs \
  '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules'
ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
  scripts/test-installed-picker.cjs \
  '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules'
```

Device-flow cancellation is checked inside the credential store's exclusive mutation callback and after write/readback and preference-reset awaits. A cancelled flow cannot enter a queued credential mutation or start further preference resets. The credential API has no commit-time cancellation: once the callback has admitted a write, cancellation during its disk persistence cannot revoke it. Serialized logout deletion follows that write; unload/host changes alone cannot promise rollback. Preference writes already handed to settings likewise cannot be revoked. The bridge never deletes or restores a record to compensate, which could overwrite a replacement account.

To exercise all three bundled transports from an unpacked or installed candidate package (not the development checkout's dependency graph), run:

```sh
ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
  scripts/test-packed-transports.cjs \
  '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules' \
  '/absolute/path/to/installed/dsh-copilot-bridge/lib/index.js'
```

The packed-transport probe uses synthetic SSE replies and rejects non-fixture network access. For the install-policy check, install an `npm pack` tarball in a fresh temporary consumer with `autoInstallPeers: false` (Harness supplies peers), `strictDepBuilds: true`, and empty `allowBuilds: {}`. The production lock should contain neither pi-ai nor Google GenAI/protobufjs; no approval should be needed. Do not run this experiment against a real desktop profile.

Installed checks use in-memory fixtures, not desktop credentials or profiles. Deterministic tests and installed-runtime checks do not replace browser acceptance or authorize live inference; any live smoke test requires separate approval.

See [stock Responses qualification](docs/research/stock-responses-qualification.md) for the installed-runtime two-tool and saved-session probe. It does not switch the production route.

For an isolated rendered Models test, run `node scripts/serve-client-ui-fixture.mjs` and open its localhost URL in a scratch browser tab. It uses production components/state with fake HTTP and semantic adapters for Harness presentation primitives. With that page owned by a Tabbit task, run `tabbit-cli nodejs --task <task> < tests/client-ui.browser.js` for keyboard pin/unpin, pending, failure/retry, hidden pins, order, filter and locale assertions. This does not exercise the installed desktop shell or the physical picker transport.

To test a local checkout without touching your desktop profile:

```sh
export DSH_HOME=~/dsh-test
dsh plugin --profile web add "$PWD" -w
dsh web --port 0
```
