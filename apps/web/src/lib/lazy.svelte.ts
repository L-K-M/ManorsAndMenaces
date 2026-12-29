// A part of the app that the first view does not need (the match screen, the
// online lobby, the rules dialog, the licences) is loaded only when it is
// opened, which keeps the entry chunk small. The service worker precaches
// every chunk of the release (pwa/serviceWorkerPlugin.ts), so a part that was
// loaded once also works offline afterwards.

export type LazyStatus = "idle" | "loading" | "ready" | "error";

/**
 * A lazily loaded module. `load()` is idempotent while ready and can be called
 * again after an error (the UI offers a retry); the caller starts it when the
 * part is opened, not before.
 */
export function lazyPart<T>(loader: () => Promise<T>) {
  let status = $state<LazyStatus>("idle");
  let value = $state<T | null>(null);
  async function load(): Promise<T> {
    if (status === "ready" && value !== null) return value;
    status = "loading";
    try {
      value = await loader();
      status = "ready";
      return value;
    } catch {
      status = "error";
      throw new Error("part failed to load");
    }
  }
  return {
    get status(): LazyStatus {
      return status;
    },
    get value(): T | null {
      return value;
    },
    load,
  };
}
