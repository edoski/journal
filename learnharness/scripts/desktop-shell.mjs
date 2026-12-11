#!/usr/bin/env node
// Chiron's own Electron shell (electron/main.cjs) against a server already
// running, with DevTools on a given port: the `shell` step of lease.toml's
// `desktop` recipe, as the Spotlight launcher loads the shell against its own
// server (LH_DEV_URL: a server the shell does not start).
//   node scripts/desktop-shell.mjs --url <server> --cdp <port> --user-data <folder>
// --user-data names the shell's userData folder (LH_USER_DATA_DIR), never his;
// the shell adds "-dev" to it, as it does for any LH_DEV_URL.
// On Linux with no display it runs under xvfb-run, where no one sees it. On a
// Mac it refuses: the window would show on Edo's screen, until the desktop
// driver's hidden shell (scripts/desktop-driver) replaces electron/main.cjs here.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { url: { type: "string" }, cdp: { type: "string" }, "user-data": { type: "string" } } });
if (!values.url || !values.cdp || !values["user-data"]) {
	console.error("usage: node scripts/desktop-shell.mjs --url <server> --cdp <port> --user-data <folder>");
	process.exit(2);
}

if (process.platform === "darwin") {
	console.error("the desktop recipe runs on Linux until the desktop driver's hidden shell lands: on a Mac its window would show on the screen");
	process.exit(1);
}

/** The Electron binary the app's packages installed (node_modules/electron/install.js). */
const electron = /** @type {string} */ (createRequire(import.meta.url)("electron"));
const args = [path.join(APP, "electron", "main.cjs"), `--remote-debugging-port=${values.cdp}`];
// Chromium's setuid sandbox needs a root-owned helper an npm install does not make.
if (process.platform === "linux") args.push("--no-sandbox");
const headless = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const [command, argv] = headless ? ["xvfb-run", ["-a", "-s", "-screen 0 2560x1600x24", electron, ...args]] : [electron, args];

const env = { ...process.env, LH_DEV_URL: values.url, LH_USER_DATA_DIR: path.resolve(values["user-data"]) };
delete env.ELECTRON_RUN_AS_NODE;
const shell = spawn(command, argv, { cwd: APP, env, stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => shell.kill(signal));
shell.once("exit", (code, signal) => process.exit(code ?? (signal ? 128 : 1)));
