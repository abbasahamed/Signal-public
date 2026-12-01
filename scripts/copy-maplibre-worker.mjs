// MapLibre v6 resolves its Web Worker relative to its own module URL, which bundler chunking breaks.
// Serve the worker as a static file instead (see setWorkerUrl in src/app/MapPoc.tsx).
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve("maplibre-gl/package.json"));
const out = join(import.meta.dirname, "..", "public", "vendor");
mkdirSync(out, { recursive: true });
copyFileSync(join(pkgDir, "dist", "maplibre-gl-worker.mjs"), join(out, "maplibre-gl-worker.mjs"));
console.log(`maplibre-gl ${JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version} worker -> public/vendor/`);
