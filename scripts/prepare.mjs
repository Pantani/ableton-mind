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

const result = spawnSync("npm", ["run", "build"], {
  cwd: root,
  stdio: "inherit",
  shell: false,
});
process.exit(result.status ?? 1);
