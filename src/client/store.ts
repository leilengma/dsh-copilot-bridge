/** Minimal external store for `useSyncExternalStore`. */
export interface Store<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
  set(next: T): void;
}

/** Create a synchronous subscription store for React external-store hooks. */
export function createStore<T>(initial: T): Store<T> {
  let snapshot = initial;
  const listeners = new Set<() => void>();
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
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

/** Bumped whenever the Host reports a credential change, so status views re-read it. */
export const authRevision = createStore(0);

/** Signal that views should reread account or model state. */
export function bumpAuthRevision(): void {
  return authRevision.set(authRevision.getSnapshot() + 1);
}
