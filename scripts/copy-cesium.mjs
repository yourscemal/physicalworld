// Copies CesiumJS static runtime assets (Workers, Assets, Widgets, ThirdParty)
// into public/cesium so the browser can load them via window.CESIUM_BASE_URL.
import { cp, mkdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "..", "node_modules", "cesium", "Build", "Cesium");
const dest = join(root, "..", "public", "cesium");

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

if (!(await exists(src))) {
  console.error("[copy-cesium] Cesium build assets not found at", src);
  process.exit(1);
}

// Skip if already copied (keeps dev startup fast).
if (await exists(join(dest, "Workers"))) {
  console.log("[copy-cesium] public/cesium already present — skipping.");
  process.exit(0);
}

await mkdir(dest, { recursive: true });
for (const dir of ["Workers", "Assets", "Widgets", "ThirdParty"]) {
  const from = join(src, dir);
  if (await exists(from)) {
    await cp(from, join(dest, dir), { recursive: true });
  }
}
console.log("[copy-cesium] Copied Cesium assets to public/cesium");
