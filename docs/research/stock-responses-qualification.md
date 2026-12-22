# Installed stock Responses adapter: qualification evidence

**Status: not pursued.** [Issue #16](https://github.com/leilengma/dsh-copilot-bridge/issues/16) qualified a candidate route that sends Copilot Responses, Messages and Auto calls through Harness's stock `PiAiAdapter`. The candidate passed the checks below, but it was not made the default and its code is not on `main`. See [Outcome](#outcome). The code, probes and unit tests are kept on the [`archive/stock-adapter-qualification`](https://github.com/leilengma/dsh-copilot-bridge/tree/archive/stock-adapter-qualification) branch and tag. Paths to scripts and tests below refer to that branch.

## Outcome

The goal was less bridge code: Harness converts transcripts, tool results and streams, so the bridge would keep only routing, refresh and billing. The candidate worked, but switching to it would have grown the bridge, not shrunk it:

- **Size.** The candidate added about 900 lines to `src/` (mainly the stock wrapper, 518 lines, and saved-history projection, 187 lines). Model-calling code grew from 1,275 to 2,087 lines.
- **Little to delete.** Chat Completions models still need the existing route, so its transcript conversion, chunk mapping and stream loop stay. A switch would leave two routes.
- **Bridge policy stays outside the stock adapter.** Auto selection pinned per attempt, raw Copilot billing, the single pre-output 401 refresh, logout abort and saved-history projection all needed wrapper code around the stock adapter.
- **Images.** The candidate accepted text only. The existing route sends images on every protocol for vision models, so a switch would have removed image input from most of the catalog or needed more code.
- **Packaging.** The candidate requires the optional peer `@deepseek-ai/dsh-llm-pi-ai`.

Revisit only if the stock adapter can absorb this policy, Chat Completions no longer needs the existing route, or a [second consumer](https://github.com/leilengma/dsh-copilot-bridge/issues/20) shows a shared need.

## Reproduce

Tested on DeepSeek Harness **0.2.2-rc.5** with bundled Pi AI **1.3.0**. Check out the archive branch and build the bridge for the legacy comparison, then run the probe inside the installed Electron runtime:

```sh
npm run build
APP='/Applications/DeepSeek Harness.app/Contents'
ELECTRON_RUN_AS_NODE=1 "$APP/MacOS/DeepSeek Harness" --conditions=import \
  scripts/test-stock-responses.cjs "$APP/Resources/app.asar/dsh/node_modules"
```

The probe uses Harness's real agent loop, native tool executor, and JSONL persistence. Only the upstream and credentials are fixtures. It blocks non-fixture requests, creates a temporary session directory per restart check, and uses separate writer and reader processes. It does not read the desktop profile or contact GitHub Copilot; only the live check below does. Here **stock** means the unmodified `PiAiAdapter` with a fixture model and retry budget of zero; **legacy** means the existing built Copilot bridge; **candidate** means the built bridge with `experimentalStockAdapter: true`, so the bridge adapter sends through its account-bound stock `PiAiAdapter`. The candidate loads `@deepseek-ai/dsh-llm-pi-ai` from this repository's `node_modules`; the probe was run with the same version (0.2.2-rc.5) installed in Harness.

## Observed

| Check                                                                                             | Result                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stock two-tool turn                                                                               | Each tool executed once. The next Responses POST contained one call and one distinct result per original `call_id`; the turn completed.                                                                                                                                                                               |
| Candidate two-tool turn ([#30](https://github.com/leilengma/dsh-copilot-bridge/issues/30))        | Each tool executed once. The next Responses POST contained exactly one call and one distinct result per original `call_id`, plus the encrypted reasoning; the turn completed. Both assistant messages were saved in Pi's v2 replay format, which shows the stock adapter handled the turn rather than the legacy one. |
| Stock → stock and legacy → legacy restart                                                         | Both original pairs and encrypted reasoning reached the next request; neither tool re-executed.                                                                                                                                                                                                                       |
| Bare stock: legacy → stock restart                                                                | Both pairs still matched and neither tool re-executed, but unprojected stock rewrote the call IDs (e.g. `call_alpha` → `call_alpha_fc_alpha`) and omitted encrypted reasoning. This is the baseline the candidate's history projection fixes.                                                                         |
| Bare stock: stock → legacy restart                                                                | Both pairs kept their original IDs without re-execution; encrypted reasoning was omitted.                                                                                                                                                                                                                             |
| Candidate fresh-process resume ([#31](https://github.com/leilengma/dsh-copilot-bridge/issues/31)) | See the next section.                                                                                                                                                                                                                                                                                                 |
| Stock pre-output 401, partial tool EOF, and caller cancellation                                   | One Responses POST each. The 401 surfaced as `AUTH`, EOF failed the turn, and cancellation reached the fetch signal. None executed a tool or saved a successful assistant message. These tests isolate the stock attempt; the candidate route is covered in the failure-injection section.                            |

## Fresh-process resume on the candidate route ([#31](https://github.com/leilengma/dsh-copilot-bridge/issues/31))

Each case writes a completed two-tool turn in one process and resumes it in another, sending one follow-up. In every case below, the saved session held both tool results, neither tool re-executed, the follow-up completed with exactly one Responses (or Chat Completions) request, and that request replayed each original call once with its own distinct result. Every fixture answer reports `copilot_usage.total_nano_aiu`; when both processes run a bridge route, the resumed session's run-credits projection reads the saved turn as **reported 2000 nano-AIU** before the follow-up and 3000 after it. The resumed session keeps its saved provider and model unless a case picks another with `agent.model.select()`. The cases follow the [legacy replay decision](https://github.com/leilengma/dsh-copilot-bridge/issues/24#issuecomment-7491822356).

| Writer → reader                                           | Call IDs        | Encrypted reasoning | Notes                                                                                                                                                                                                   |
| --------------------------------------------------------- | --------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Legacy → candidate, same model                            | Original        | Replayed            | The projection upgrades the legacy envelope; a copy of the same session resumed on the legacy route sent identical replayed input (item types, IDs, call IDs, outputs and encrypted reasoning).         |
| Candidate → candidate, same model                         | Original        | Replayed            |                                                                                                                                                                                                         |
| Legacy → candidate, Auto selects the saved model          | Original        | Replayed            | Both turns saved as `auto`. The reader made one Auto selection, which picked the saved model again, and replayed natively; replayed input matched the legacy route.                                     |
| Candidate → candidate, Auto selects the saved model       | Original        | Replayed            | As above, for a stock-written envelope.                                                                                                                                                                 |
| Legacy → candidate, model switch                          | Paired, neutral | Omitted             | The user picks the other model with `agent.model.select()` before the follow-up.                                                                                                                        |
| Candidate → candidate, model switch                       | Paired, neutral | Omitted             |                                                                                                                                                                                                         |
| Legacy → candidate, model moved to Chat Completions       | Paired, neutral | Omitted             | Same model ID; the reader's catalog offers it only on `/chat/completions`, so the follow-up uses another API.                                                                                           |
| Candidate → candidate, model moved to Chat Completions    | Paired, neutral | Omitted             |                                                                                                                                                                                                         |
| Native `github-copilot` provider → candidate              | Paired, neutral | Omitted             | Written by the stock adapter registered as `github-copilot`. Harness's `LlmRuntime` strips replay state owned by another adapter before the bridge sees it, so nothing crosses providers.               |
| Legacy → candidate, envelope claims an unexecuted call    | Paired, neutral | Omitted             | Between processes, the saved legacy envelope gains a third call that Harness never executed. The request contains neither that call nor a result for it.                                                |
| Candidate → candidate, envelope claims an unexecuted call | Paired, neutral | Omitted             | As above, with a v2 envelope that gains an extra tool-call block.                                                                                                                                       |
| Candidate → legacy (downgrade)                            | Original        | Omitted             | The current legacy route stands in for an older bridge; it reads the stock v2 envelope as neutral content. Credits are still read, before and after the follow-up. A released older bridge was not run. |

“Paired, neutral” means the check does not pin call IDs: each call appears once with exactly its own result. The unexecuted-call case edits the session file to simulate drift; the unit tests in `tests/bridge-adapter.test.ts` cover the other mismatches (edited reasoning text, changed call IDs, malformed envelopes, and Auto without a recorded model) for legacy envelopes. The commentary phase is not in the fixture and is not checked here.

## Failure injection on the candidate route ([#32](https://github.com/leilengma/dsh-copilot-bridge/issues/32))

The probe counts attempts by owner: Responses POSTs, Auto selections, and token exchanges at `/copilot_internal/v2/token`, which are the bridge's only way to refresh. Stock Pi runs with a retry budget of zero, so it never retries on its own.

| Injection                                   | Result                                                                                                                                                                                                                                                           |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 401 before any output                       | Two POSTs and one extra token exchange; the resent request completes the turn and no tool runs.                                                                                                                                                                  |
| A second 401 before any output              | Two POSTs and one extra exchange, then an `AUTH` turn error. Nothing is committed and no charge is published.                                                                                                                                                    |
| EOF after a partial tool call               | One POST, no exchange, turn error. The tool does not execute and no assistant message is saved.                                                                                                                                                                  |
| Caller cancellation mid-stream              | One POST; the abort reaches the fetch signal and the turn ends as aborted. Nothing is committed.                                                                                                                                                                 |
| Logout before Auto selection                | No selection and no POST; the turn fails.                                                                                                                                                                                                                        |
| Logout while the Auto selection is answered | One selection and no POST; the turn ends with `ABORTED`.                                                                                                                                                                                                         |
| Logout mid-stream                           | One POST; the account signal aborts the fetch, so stock Pi honors it, and the turn ends with `ABORTED`. The fixture then offers a completion that reports a charge; it is never read, no refresh is attempted, nothing is committed, and no charge is published. |

The unit tests in `tests/bridge-adapter.test.ts` and `tests/host-plugin.test.ts` pin the same rules at the HTTP boundary, for concrete models and Auto. They also cover what the probe cannot observe: the failed attempt yields no Harness chunk, the resend carries the new token, an Auto refresh repeats the whole attempt (selection included), a logout after selection but before inference sends nothing, a logout during the refresh sends nothing, and the bridge never resends after output, cancellation, or a change of account or endpoint. In the probe, a partial stream carries no charge, so its no-charge check covers only the mid-stream logout; the unit tests check that a failed attempt publishes no charge.

## Existing-route regressions and live continuation ([#33](https://github.com/leilengma/dsh-copilot-bridge/issues/33))

Regressions, on Node 24.21.0 and the installed Harness 0.2.2-rc.5: `npm run check` (257 tests), `scripts/test-installed-harness.cjs`, `scripts/test-installed-picker.cjs`, `scripts/test-packed-transports.cjs` against a freshly packed tarball, and this probe (28 tests). All pass.

`scripts/test-live-two-tool.cjs` is the one check that contacts GitHub Copilot. It runs the same Harness agent loop and native tool executor with the built bridge on the candidate route, against a real account. It refuses to run without `COPILOT_BRIDGE_LIVE=1`, so it cannot pass by being skipped. Sign-in uses the bridge's own device-flow route; the token stays in an in-memory credential store and is never written, every credential the process sees is scrubbed from printed output, and the desktop profile is not read. The two tools return random values, so the model cannot answer without them.

```sh
npm run build
APP='/Applications/DeepSeek Harness.app/Contents'
COPILOT_BRIDGE_LIVE=1 COPILOT_BRIDGE_LIVE_MODEL='GPT-6.2 Sol' \
  COPILOT_BRIDGE_LIVE_ENTERPRISE_URL=<ghe.com host, if any> \
  ELECTRON_RUN_AS_NODE=1 "$APP/MacOS/DeepSeek Harness" --conditions=import \
  scripts/test-live-two-tool.cjs "$APP/Resources/app.asar/dsh/node_modules"
```

Recorded run, on a GitHub Enterprise Cloud (`ghe.com`) Copilot account with `gpt-6.2-sol` over `/responses`:

| Check                | Result                                                                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tool execution       | `alpha` and `beta` each executed once.                                                                                                                                                                                                                                         |
| Continuation request | The second Responses POST carried both `function_call` items and exactly one `function_call_output` per `call_id` Copilot issued in the first response's stream, each with its own tool's value. The probe sent exactly one POST per assistant message, so nothing was resent. |
| Completion           | The turn ended `completed`; the answer repeated both values. Both assistant messages were saved in Pi's v2 replay format, so the stock adapter handled the turn.                                                                                                               |
| Billing              | The run-credits projection read **reported 110,600,000 nano-AIU** for the two responses.                                                                                                                                                                                       |
| Encrypted reasoning  | The model returned no reasoning item on this short turn, so the live run does not exercise reasoning replay; the fixture checks above do.                                                                                                                                      |

A github.com account with no Copilot models enabled for the picker (every `/models` row `model_picker_enabled: false`) cannot run the probe: the bridge offers no model, and the probe stops before inference and lists the catalog rows.
