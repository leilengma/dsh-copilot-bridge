# Installed stock Responses adapter: qualification evidence

[Issue #16](https://github.com/leilengma/dsh-copilot-bridge/issues/16) remains open. This is a credential-free test of the stock adapter, not a release pass or a production route switch.

## Reproduce

Tested on DeepSeek Harness **0.2.2-rc.5** with bundled Pi AI **1.3.0**. Build the current bridge for the legacy comparison, then run the probe inside the installed Electron runtime:

```sh
npm run build
APP='/Applications/DeepSeek Harness.app/Contents'
ELECTRON_RUN_AS_NODE=1 "$APP/MacOS/DeepSeek Harness" --conditions=import \
  scripts/test-stock-responses.cjs "$APP/Resources/app.asar/dsh/node_modules"
```

The probe uses Harness's real agent loop, native tool executor, and JSONL persistence. Only the upstream and credentials are fixtures. It blocks non-fixture requests, creates a temporary session directory per restart check, and uses separate writer and reader processes. It does not read the desktop profile or contact GitHub Copilot. Here **stock** means the unmodified `PiAiAdapter` with a fixture model and retry budget of zero; **legacy** means the existing built Copilot bridge; **candidate** means the built bridge with `experimentalStockAdapter: true`, so the bridge adapter sends through its account-bound stock `PiAiAdapter`. The candidate loads `@deepseek-ai/dsh-llm-pi-ai` from this repository's `node_modules`; the probe was run with the same version (0.2.2-rc.5) installed in Harness.

## Observed

| Check                                                                                      | Result                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stock two-tool turn                                                                        | Each tool executed once. The next Responses POST contained one call and one distinct result per original `call_id`; the turn completed.                                                                                                                                                                               |
| Candidate two-tool turn ([#30](https://github.com/leilengma/dsh-copilot-bridge/issues/30)) | Each tool executed once. The next Responses POST contained exactly one call and one distinct result per original `call_id`, plus the encrypted reasoning; the turn completed. Both assistant messages were saved in Pi's v2 replay format, which shows the stock adapter handled the turn rather than the legacy one. |
| Stock → stock and legacy → legacy restart                                                  | Both original pairs and encrypted reasoning reached the next request; neither tool re-executed.                                                                                                                                                                                                                       |
| Legacy → stock restart                                                                     | Both pairs still matched and neither tool re-executed, but stock rewrote the call IDs (e.g. `call_alpha` → `call_alpha_fc_alpha`) and omitted encrypted reasoning. This is a compatibility gap, not a pass for same-model replay.                                                                                     |
| Stock → legacy restart                                                                     | Both pairs kept their original IDs without re-execution; encrypted reasoning was omitted. Billing was not measured in this restart test.                                                                                                                                                                              |
| Stock pre-output 401, partial tool EOF, and caller cancellation                            | One Responses POST each. The 401 surfaced as `AUTH`, EOF failed the turn, and cancellation reached the fetch signal. None executed a tool or saved a successful assistant message. These tests isolate the stock attempt; they do not exercise bridge credential refresh.                                             |

## Before switching the route

- Carry the [legacy history projection decision](https://github.com/leilengma/dsh-copilot-bridge/issues/24#issuecomment-7491822356) into the candidate. Re-run fresh-process resume with same-model and Auto history, neutral fallback, downgrade, and persisted credits. The bare-stock fallback assertion in the probe documents the current gap, not the desired candidate behavior.
- Exercise the candidate's account-bound Auto selection and raw billing. Inject pre-output 401, partial-output disconnect, caller cancellation, and logout before selection, before inference, and during streaming. Count attempts by owner: no hidden transport retry, at most one bridge credential refresh before any chunk, and no replay after output or cancellation. Confirm that a partial call does not execute or commit as successful and that logout does not publish a charge.
- Re-run existing-route regressions alongside the candidate checks.
- Record a separately approved **live Copilot two-tool continuation on the candidate route**. No live test was run here. Keep the existing route and ship the compatibility note only with a qualified switch.
