import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// The entry chunk is the first view's download. The match screen, the online
// lobby, the rules dialog, the licences and the tutorial texts load only when
// opened (App.svelte's lazy parts), which keeps it at 138,679 bytes. The budget
// below fails the build's tests when the first view grows past 200 kB: that is
// ~60 kB of headroom for small features, and still 300 kB under Rolldown's
// 500 kB chunk warning, which failOnBuildWarnings turns into a build error.

const BUDGET_BYTES = 200_000;

it("the first-view (entry) chunk stays within its budget", () => {
  const webRoot = fileURLToPath(new URL("..", import.meta.url));
  const viteBin = join(webRoot, "node_modules/vite/bin/vite.js");
  const outDir = mkdtempSync(join(tmpdir(), "mm-build-size-"));
  try {
    // Vitest runs with NODE_ENV=test, which would change the build; force the
    // production build that actually ships.
    execFileSync(process.execPath, [viteBin, "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "warn"], {
      cwd: webRoot,
      stdio: "inherit",
      timeout: 180_000,
      env: { ...process.env, NODE_ENV: "production" },
    });
    const entry = readdirSync(join(outDir, "assets")).filter((f) => /^index-[^/]*\.js$/.test(f));
    expect(entry, "exactly one entry chunk").toHaveLength(1);
    const size = statSync(join(outDir, "assets", entry[0]!)).size;
    console.log(`entry chunk ${entry[0]}: ${size} bytes (budget ${BUDGET_BYTES})`);
    expect(size).toBeLessThanOrEqual(BUDGET_BYTES);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}, 240_000);
