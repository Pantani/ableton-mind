#!/usr/bin/env node
// Runs via npm's `prepare` lifecycle after install in a local checkout or git
// clone. Builds dist/ so the package.json `bin` targets exist by the time
// `npm publish` validates them — removing the "No bin file found" warning.
// Skipped when devDeps are absent (production install) or dist/ already exists
// (published tarball, cached build).
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const hasTsup = existsSync(resolve(root, "node_modules/tsup/package.json"));
if (!hasTsup) process.exit(0);

const alreadyBuilt =
  existsSync(resolve(root, "dist/index.js")) &&
  existsSync(resolve(root, "dist/cli/doctor.js"));
if (alreadyBuilt) process.exit(0);

// npm sets npm_execpath to the JS entrypoint of its current CLI; running it
// through node avoids the `npm` vs `npm.cmd` shim on Windows (spawnSync with
// shell: false cannot resolve the .cmd wrapper) and keeps the same lifecycle.
const npmCli = process.env.npm_execpath;
if (!npmCli) {
  console.error("prepare: npm_execpath not set; skip when invoked outside npm.");
  process.exit(0);
}

const result = spawnSync(process.execPath, [npmCli, "run", "build"], {
  cwd: root,
  stdio: "inherit",
  shell: false,
});
process.exit(result.status ?? 1);
