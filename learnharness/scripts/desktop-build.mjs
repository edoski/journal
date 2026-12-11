#!/usr/bin/env node
// Builds Chiron's production server as the packaged app runs it: `next build`
// (output: "standalone"), then scripts/build-server.mjs, as `desktop:dist`
// does. The `build` step of lease.toml's `desktop` recipe, which runs it again
// whenever the app's source changes (the step's `inputs`).
//   node scripts/desktop-build.mjs
// next build points the committed next-env.d.ts at the build's types (next dev
// at its own): it is put back, so the checkout never reads as changed.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nextEnv = path.join(APP, "next-env.d.ts");
const kept = fs.existsSync(nextEnv) ? fs.readFileSync(nextEnv) : null;
try {
	execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { cwd: APP, stdio: "inherit" });
	execFileSync(process.execPath, ["scripts/build-server.mjs"], { cwd: APP, stdio: "inherit" });
} finally {
	if (kept) fs.writeFileSync(nextEnv, kept);
}
