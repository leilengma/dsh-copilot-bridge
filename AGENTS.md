# Coding conventions

Apply the [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html) to handwritten TypeScript in `src/` and `tests/`. Use braces on control flow, prefer `const`, use `let` rather than `var` for reassignment, and narrow `unknown` instead of writing `any`. Use Prettier for layout and review guide conventions that ESLint cannot judge (e.g. meaningful names). Run `npm run check` before pushing; fix violations rather than disabling rules. Rebuild generated `lib/` files instead of editing them by hand.

## Refactoring conventions

1. **Use classes for lifecycles, functions for transformations.** A service that owns a cache, pending request, timer, or subscription should own its reset and disposal too. Use TypeScript `private` members and construct the service directly with `new`. When changing an internal API, migrate its callers in the same change instead of keeping a compatibility factory. Leave stateless mappers as functions.

2. **Design constructors for the running app.** Pass the collaborators the host actually supplies: `new AccessTokenManager(readAccount, logger)`. Use named options only for genuine runtime choices; avoid a `FooDeps` type per class. Test network and timing behavior at the HTTP boundary and with a simulated clock, rather than injecting test-only transports, timers, or subclasses. Keep interfaces that describe real data or service boundaries beside their owner.

3. **Organize by responsibility, not by syntax or line count.** Keep `src/host/index.ts` for construction and wiring: `harness/` adapts the host, `copilot/` speaks the upstream protocols, and `auth/` owns account lifecycles. Split large modules at steps a reader can follow (prepare a call → convert the transcript → stream → map chunks). Keep decisions that enforce one rule together: retry after a 401 and the check that no chunk has been emitted belong in the same stream loop.

4. **Share mechanics through composition; keep policy local.** `AccessTokenManager` and `LiveCatalog` each own a `ListenerSet`, but decide independently when to notify. Prefer a local event for “something changed,” a direct or awaited call for “do this and give me the result,” and an `AbortSignal` for cancellation. Don’t make an account reset depend on subscriber order.

5. **Preserve behavior, not obsolete structure.** Run the focused tests before and after a structural change, then run `npm run check` on Node 24.11. Verify observable guarantees: late results cannot publish after logout or a host switch; a stream is never replayed after its first chunk; diagnostics do not disclose credentials. TypeScript `private` is not runtime redaction.
