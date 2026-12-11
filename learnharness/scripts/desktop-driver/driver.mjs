#!/usr/bin/env node
// The production desktop app on a scratch demo world, hidden, with CDP on a
// given port: the one way to check the UI (AGENTS.md, "Checking the UI").
//
//   lease run --ports CDP,PORT -- sh -c 'node scripts/desktop-driver/driver.mjs --world <folder> --cdp $CDP --port $PORT [--lights]'
//   node scripts/desktop-driver/driver.mjs --world <folder> [--cdp 9333] [--port N] [--size 1512x949] [--lights] [--build] [--show]
//
// --world   a scratch folder for the demo world; seeded on first use with the
//           Logbook adapter (serve.mjs --prepare), whose environment the server
//           then runs in, so nothing reads or writes his data, vault or keys.
// --cdp     the DevTools port to drive the window on (puppeteer.connect, or client.mjs).
// --port    the app server's port (one the system picks by default). On Edo's Mac both come from lease.
// --size    the window's content size in points; Edo's is 1512x949 (a 1512x982 screen less the menu bar).
// --lights  draw the traffic lights' stand-in over the page (always on Linux,
//           the "Mac chrome" mode: the layout the Mac shows, with the lights where AppKit draws them).
// --build   rebuild the production server first (it builds when none exists or the app's source changed).
// --show    put the window on screen (a developer's own look; never on Edo's Mac for a check).
//
// It serves the app as the Spotlight launcher does (scripts/launcher/launch.cjs):
// `next build`'s standalone server, and electron/main.cjs pointed at it. It
// prints one JSON line, {cdp, control, url, …}, once the window has loaded,
// then runs until SIGINT or SIGTERM and stops everything it started.
// On Linux it runs under xvfb-run (install the xvfb package), unless --show.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { launchShell } from "./client.mjs";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { waitForServer } = createRequire(import.meta.url)("../../electron/server-ready.cjs");
const ADAPTER = process.env.LH_WORLD_ADAPTER || path.join(os.homedir(), ".config", "logbook", "adapters", "journal", "serve.mjs");

const { values } = parseArgs({
	options: {
		world: { type: "string" },
		cdp: { type: "string", default: "9333" },
		port: { type: "string" },
		size: { type: "string", default: "1512x949" },
		lights: { type: "boolean", default: false },
		build: { type: "boolean", default: false },
		show: { type: "boolean", default: false },
	},
});
if (!values.world) {
	console.error("usage: driver.mjs --world <scratch folder> [--cdp 9333] [--port N] [--size 1512x949] [--lights] [--build] [--show]");
	process.exit(2);
}
const world = path.resolve(values.world);
const [width, height] = values.size.split("x").map(Number);

/** The app's source as it stands: the commit, the tracked edits and the new files (git ignores .next and data). */
function sourceKey() {
	const git = (...args) => execFileSync("git", args, { cwd: appDir, encoding: "utf8", maxBuffer: 64 << 20 });
	const untracked = git("ls-files", "--others", "--exclude-standard", "-z", "--", ".").split("\0").filter(Boolean);
	const hash = createHash("sha256").update(git("rev-parse", "HEAD")).update(git("diff", "HEAD", "--", "."));
	for (const file of untracked) hash.update(file).update(readFileSync(path.join(appDir, file)));
	return hash.digest("hex");
}

/** `next build` and the server payload, as the launcher builds them; next-env.d.ts is put back. */
function build() {
	const nextEnv = path.join(appDir, "next-env.d.ts");
	const kept = existsSync(nextEnv) ? readFileSync(nextEnv) : null;
	try {
		execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { cwd: appDir, stdio: "inherit" });
		execFileSync(process.execPath, ["scripts/build-server.mjs"], { cwd: appDir, stdio: "inherit" });
	} finally {
		if (kept) writeFileSync(nextEnv, kept);
	}
}

const freePort = () =>
	new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.listen(0, "127.0.0.1", () => {
			const { port } = /** @type {net.AddressInfo} */ (srv.address());
			srv.close(() => resolve(port));
		});
		srv.on("error", reject);
	});

const adapter = await import(pathToFileURL(ADAPTER).href).catch(() => {
	console.error(`no Logbook adapter at ${ADAPTER}: it seeds the demo world and names its environment (set LH_WORLD_ADAPTER)`);
	process.exit(2);
});
const where = adapter.layout(world);
if (!existsSync(where.engine)) execFileSync(process.execPath, [ADAPTER, "--data", world, "--prepare"], { cwd: appDir, stdio: "inherit" });
const { python } = JSON.parse(readFileSync(where.engine, "utf8"));

const standalone = path.join(appDir, ".next", "standalone");
const stamp = path.join(appDir, ".next", "lh-driver-build");
const key = sourceKey();
if (values.build || !existsSync(path.join(standalone, "server.js")) || !existsSync(stamp) || readFileSync(stamp, "utf8") !== key) {
	build();
	writeFileSync(stamp, key);
}

const port = values.port ? Number(values.port) : await freePort();
const url = `http://127.0.0.1:${port}`;
const secret = randomBytes(32).toString("hex");
const engine = path.resolve(appDir, "..");
const server = spawn(process.execPath, [path.join(standalone, "server.js")], {
	cwd: standalone,
	env: { ...adapter.appEnv({ sandbox: where.sandbox, engine, python, port }), NODE_ENV: "production", HOSTNAME: "127.0.0.1", LH_DESKTOP_API_SECRET: secret },
	stdio: ["ignore", "pipe", "inherit"],
	detached: true,
});
let shell = null;
const stop = async () => {
	await shell?.close().catch(() => {});
	try {
		process.kill(-server.pid, "SIGTERM");
	} catch {
		/* already gone */
	}
	process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
server.once("exit", (code) => {
	console.error(`the server exited (${code})`);
	void stop();
});
await waitForServer(server, url, { timeoutMs: 120_000 });
server.stdout.resume();

shell = await launchShell({
	url,
	cdp: Number(values.cdp),
	width,
	height,
	lights: values.lights || process.platform !== "darwin",
	show: values.show,
	userData: path.join(world, "electron"),
	env: { LH_DESKTOP_API_SECRET: secret },
});
const state = await shell.state();
await shell.browser.disconnect();
console.log(JSON.stringify({ cdp: shell.cdp, control: shell.control, url, world, ...state }));
