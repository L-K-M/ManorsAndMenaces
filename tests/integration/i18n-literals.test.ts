import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EN } from "@manors-menaces/content";
import { EN_LAZY } from "@manors-menaces/content/lazy";

// Guards the i18n discipline (spec §71): every user-facing string goes
// through t() with a key in the catalog, and Svelte templates contain no
// bare English text. Dynamic keys (template literals) cannot be checked
// statically; the resource/card/menace/quest families are covered by the
// content package's own completeness tests.
//
// The catalog has two halves: EN (loaded with the first view) and EN_LAZY
// (the tutorial.* texts, a separate chunk loaded only when the rules dialog
// or the tutorial coach opens — see apps/web/src/lib/i18n.ts). A key may live
// in exactly one of them, and a tutorial.* key may only be used from files
// that are themselves lazy (not statically reachable from the entry), or the
// first view would either download the lazy chunk or show raw keys.

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "web", "src");
const ENTRY = join(SRC, "main.ts");
const require = createRequire(join(SRC, "package.json"));

function sourceFiles(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p, ext));
    else if (entry.endsWith(ext)) out.push(p);
  }
  return out;
}

/** Development-only surfaces; not player-facing. */
const DEV_ONLY = new Set(["lib/components/DebugPanel.svelte"]);
/** Path relative to apps/web/src with forward slashes on every platform. */
const relPath = (file: string): string => relative(SRC, file).split(sep).join("/");
const isPlayerFacing = (rel: string): boolean => !DEV_ONLY.has(rel);

/**
 * Extract template text nodes: character runs outside tags and outside
 * Svelte `{...}` expressions. `=>` inside attributes would otherwise end a
 * tag early, so it is neutralised first.
 */
export function templateTextNodes(template: string): string[] {
  const src = template.replace(/=>/g, " ");
  const out: string[] = [];
  let depth = 0; // brace depth (expressions, including inside tags)
  let inTag = false;
  let text = "";
  const flush = () => {
    if (text.trim()) out.push(text);
    text = "";
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string;
    if (c === "{") {
      depth++;
      if (!inTag) flush();
      continue;
    }
    if (c === "}") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (c === "<" && depth === 0) {
      flush();
      inTag = true;
      continue;
    }
    // A '>' inside an attribute expression (disabled={x > 0}) does not end
    // its tag.
    if (c === ">" && depth === 0) {
      if (inTag) inTag = false;
      else text += c;
      continue;
    }
    if (inTag || depth > 0) continue;
    text += c;
  }
  flush();
  return out;
}

/**
 * Files the first view downloads: the static import graph from the entry.
 * Dynamic import() is not followed — those files are the lazy parts.
 */
function firstViewFiles(): Set<string> {
  const seen = new Set<string>();
  const queue = [ENTRY];
  const importRe = /(?:\bimport|\bexport)\s[^'"]*?\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']/g;
  const resolveSpec = (spec: string, from: string): string | null => {
    if (spec.startsWith(".")) {
      const base = resolve(dirname(from), spec);
      for (const cand of [base, `${base}.ts`, `${base}.svelte`, `${base}.js`, join(base, "index.ts"), join(base, "index.js")]) {
        if (existsSync(cand) && statSync(cand).isFile()) return cand;
      }
      return null;
    }
    try {
      return require.resolve(spec, { paths: [dirname(from)] });
    } catch {
      return null; // CSS, fonts, json, …: no t() keys there
    }
  };
  while (queue.length) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    let src: string;
    try {
      src = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const m of src.matchAll(importRe)) {
      const spec = (m[1] ?? m[2]) as string;
      const target = resolveSpec(spec, file);
      if (target && /\.(ts|svelte|js|mjs)$/.test(target)) queue.push(target);
    }
  }
  return seen;
}

describe("i18n discipline (spec §71)", () => {
  it("every static t() key exists in exactly one catalog half", () => {
    const both = Object.keys(EN).filter((k) => Object.hasOwn(EN_LAZY, k));
    expect(both, "keys standing in both EN and EN_LAZY").toEqual([]);
    const missing: string[] = [];
    const keyRe = /\bt\(\s*["']([^"']+)["']/g;
    for (const ext of [".ts", ".svelte"]) {
      for (const file of sourceFiles(SRC, ext)) {
        const src = readFileSync(file, "utf8");
        for (const m of src.matchAll(keyRe)) {
          const key = m[1] as string;
          if (!Object.hasOwn(EN, key) && !Object.hasOwn(EN_LAZY, key)) missing.push(`${relPath(file)}: ${key}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("tutorial.* keys are used only from lazy (non-first-view) files", () => {
    const firstView = firstViewFiles();
    const offenders: string[] = [];
    const keyRe = /\bt\(\s*["'](tutorial\.[^"']+)["']/g;
    for (const ext of [".ts", ".svelte"]) {
      for (const file of sourceFiles(SRC, ext)) {
        const src = readFileSync(file, "utf8");
        if (src.match(keyRe) && firstView.has(file)) offenders.push(relPath(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("Svelte templates contain no bare English text nodes", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC, ".svelte")) {
      const rel = relPath(file);
      if (!isPlayerFacing(rel)) continue;
      let src = readFileSync(file, "utf8");
      src = src.replace(/<script[\s\S]*?<\/script>/g, "");
      src = src.replace(/<style[\s\S]*?<\/style>/g, "");
      src = src.replace(/<!--[\s\S]*?-->/g, "");
      for (const node of templateTextNodes(src)) {
        const words = node.replace(/&[a-z]+;/g, " ").match(/[A-Za-z]{3,}/g);
        if (words) offenders.push(`${rel}: ${words.join(" ")}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
