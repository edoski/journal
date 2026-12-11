// Drives the app's Electron shell (shell.cjs) over CDP: the one way to check
// the UI (AGENTS.md, "Checking the UI"). `launchShell` starts the shell on any
// URL (a test's page, or the production server driver.mjs starts) and returns
// the app's page with the window's own controls: its size, its zoom and the
// traffic lights' box from the window's settings.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const electron = /** @type {string} */ (createRequire(import.meta.url)("electron"));

/** On Linux the window always runs under a virtual display, unless it is asked onto the screen. */
const virtualDisplay = (show) => process.platform === "linux" && !show;

/**
 * @param {{ url: string, cdp?: number, control?: number, width?: number, height?: number, lights?: boolean, show?: boolean,
 *           userData?: string, env?: Record<string, string> }} options
 *   `url`: the server the window loads; `cdp`: the DevTools port (0: any free one); `control`: the control channel's (0: any);
 *   `width`/`height`: the window's content size in points (Edo's 1512×949: his 1512×982 screen less the menu bar);
 *   `lights`: draw the traffic lights' stand-in (on Linux, and in screenshots, where the real ones never appear);
 *   `show`: put the window on screen, for a developer's own look; `userData`: a scratch folder (a new one by default).
 */
export async function launchShell({ url, cdp = 0, control = 0, width = 1512, height = 949, lights = process.platform !== "darwin", show = false, userData, env = {} }) {
	const scratch = userData ?? mkdtempSync(path.join(tmpdir(), "lh-desktop-"));
	const args = [path.join(here, "shell.cjs"), `--remote-debugging-port=${cdp}`];
	if (process.platform === "linux") args.push("--no-sandbox");
	const [command, argv] = virtualDisplay(show) ? ["xvfb-run", ["-a", "-s", "-screen 0 2560x1600x24", electron, ...args]] : [electron, args];
	const base = { ...process.env, ...env };
	delete base.ELECTRON_RUN_AS_NODE;
	const child = spawn(command, argv, {
		env: {
			...base,
			LH_DEV_URL: url,
			LH_USER_DATA_DIR: scratch,
			LH_DRIVER_SIZE: `${width}x${height}`,
			LH_DRIVER_LIGHTS: lights ? "1" : "0",
			LH_DRIVER_SHOW: show ? "1" : "0",
			LH_DRIVER_CONTROL: String(control),
		},
		stdio: ["ignore", "pipe", "pipe"],
		detached: true,
	});
	let log = "";
	/** @type {Promise<number | null>} The shell's exit code, once it exits. */
	const exited = new Promise((done) => child.once("exit", (code) => done(code)));
	const ready = await new Promise((resolve, reject) => {
		let devtools = null;
		let window = null;
		const settle = () => devtools && window && resolve({ devtools, ...window });
		const read = (chunk) => {
			// The shell logs for as long as it runs: keep its tail, for the errors below.
			log = (log + chunk).slice(-20_000);
			const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(log)?.[1];
			if (port) devtools = Number(port);
			const line = /LH_DRIVER_READY (\{.*\})\n/.exec(log)?.[1];
			if (line) window = JSON.parse(line);
			settle();
		};
		child.stdout.on("data", read);
		child.stderr.on("data", read);
		child.once("exit", (code) => reject(new Error(`the shell exited (${code}) before its window loaded:\n${log.slice(-2000)}`)));
		setTimeout(() => reject(new Error(`the shell's window did not load in 60 s:\n${log.slice(-2000)}`)), 60_000).unref();
	});
	const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${ready.devtools}`, defaultViewport: null });
	const target = await browser.waitForTarget((t) => t.type() === "page" && t.url().startsWith(new URL(url).origin));
	const page = /** @type {import("puppeteer-core").Page} */ (await target.page());
	// tsx names a test's functions with an `__name` helper, which a function sent to page.evaluate carries into the page.
	await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
	await page.evaluate("globalThis.__name = (fn) => fn");
	const call = async (method, pathname) => {
		const res = await fetch(`http://127.0.0.1:${ready.control}${pathname}`, { method });
		if (!res.ok) throw new Error(`${pathname}: ${res.status} ${await res.text()}`);
		return /** @type {Promise<ShellState>} */ (res.json());
	};
	return {
		page,
		browser,
		cdp: ready.devtools,
		control: ready.control,
		exited,
		/** The window's content size, zoom and the lights' box (from the window's settings). */
		state: () => call("GET", "/state"),
		/** Resizes the window's content, as dragging its edge does. */
		resize: (w, h = height) => call("POST", `/size?width=${w}&height=${h}`),
		/** ⌘+ / ⌘- / ⌘0: the View menu's zoom (applyZoom in electron/main.cjs). */
		zoom: (factor) => call("POST", `/zoom?factor=${factor}`),
		async close() {
			await browser.disconnect().catch(() => {});
			try {
				process.kill(-child.pid, "SIGTERM");
			} catch {
				/* already gone */
			}
			await new Promise((done) => (child.exitCode !== null ? done() : child.once("exit", done)));
			if (!userData) rmSync(scratch, { recursive: true, force: true });
		},
	};
}

/** @typedef {{ width: number, height: number, zoom: number, platform: string, url: string,
 *   lights: { left: number, top: number, right: number, bottom: number, size: number, gap: number } }} ShellState */
