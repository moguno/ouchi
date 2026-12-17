// Generates the icon search index (prefix -> icon names) from the
// bundled @iconify/json package, next to the server bundle. The
// portal loads it on first icon search instead of scanning every
// icon set file. Run as part of `npm run build:server`.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const dataDir = dirname(require.resolve("@iconify/json/json/mdi.json"));
const outDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "server-dist",
);

const index = {};
let total = 0;
for (const file of readdirSync(dataDir).sort()) {
  if (!file.endsWith(".json")) {
    continue;
  }
  const set = JSON.parse(readFileSync(join(dataDir, file), "utf8"));
  const names = [
    ...Object.keys(set.icons),
    ...Object.keys(set.aliases ?? {}),
  ];
  index[file.slice(0, -".json".length)] = names;
  total += names.length;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "iconify-index.json"), JSON.stringify(index));
console.log(
  `iconify index: ${Object.keys(index).length} sets, ${total} icons`,
);
