import { EN } from "@manors-menaces/content";

// Localization (spec §71). All user-facing text goes through t(); the rules
// engine only deals in ids.
const catalogs: Record<string, Record<string, string>> = { en: { ...EN } };
let locale = "en";

export function setLocale(next: string): void {
  if (catalogs[next]) locale = next;
}

export function t(key: string, params: Record<string, string | number> = {}): string {
  const template = catalogs[locale]?.[key] ?? EN[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`));
}

export function hasKey(key: string): boolean {
  return key in (catalogs[locale] ?? EN);
}

let lazyTextsLoaded = false;
/**
 * Loads the texts only the rules dialog and the tutorial coach use. They live in
 * their own chunk (@manors-menaces/content/lazy), fetched only when one of them
 * is opened, so the first view does not download them.
 */
export async function ensureLazyTexts(): Promise<void> {
  if (lazyTextsLoaded) return;
  const { EN_LAZY } = await import("@manors-menaces/content/lazy");
  Object.assign(catalogs["en"] as Record<string, string>, EN_LAZY);
  lazyTextsLoaded = true;
}
