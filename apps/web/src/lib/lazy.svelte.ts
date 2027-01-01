// A part of the app that the first view does not need (the match screen, the
// online lobby, the rules dialog, the licences) is loaded only when it is
// opened, which keeps the entry chunk small. The service worker precaches
// every chunk of the release (pwa/serviceWorkerPlugin.ts), so a part that was
// loaded once also works offline afterwards.

export type LazyStatus = "idle" | "loading" | "ready" | "error";

/**
 * A lazily loaded module. `load()` is idempotent while ready; the caller starts
 * it when the part is opened, not before. After an error the UI offers a page
 * reload, not a retry: a module that failed to load stays failed in the page's
 * module map for the life of the page, so importing the same address again can
 * never recover, and a chunk renamed away by a release 404s forever.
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
