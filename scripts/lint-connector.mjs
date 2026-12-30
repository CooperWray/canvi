import { readdir, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(new URL("..", import.meta.url).pathname);

async function walk(dir, predicate, files = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, predicate, files);
    else if (predicate(full)) files.push(full);
  }
  return files;
}

function checkJs(file) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${file}: ${result.stderr || result.stdout}`);
  }
}

const jsFiles = [
  ...(await walk(path.join(root, "worker"), (file) => file.endsWith(".js") || file.endsWith(".mjs"))),
  ...(await walk(path.join(root, "extension"), (file) => file.endsWith(".js") || file.endsWith(".mjs"))),
  path.join(root, "scripts/lint-connector.mjs"),
];

for (const file of jsFiles) checkJs(file);

const reader = await readFile(path.join(root, "extension/read-get.js"), "utf8");
if (!/method:\s*"GET"/.test(reader) || /method:\s*"(POST|PUT|PATCH|DELETE)"/.test(reader)) {
  throw new Error("extension/read-get.js must issue GET only");
}

const py = spawnSync("python3", ["-m", "py_compile", "sync/canvi_sync.py", "sync/pdf_text.py", "sync/test_sync.py"], {
  cwd: root,
  encoding: "utf8",
});
if (py.status !== 0) throw new Error(py.stderr || "python compile failed");

console.log(`lint-ok ${jsFiles.length} js files`);
