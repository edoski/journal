/** Platform window chrome + packaging policy, without launching Electron. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, it } from "node:test";

const require = createRequire(import.meta.url);
const mainFile = fileURLToPath(new URL("../electron/main.cjs", import.meta.url));
const mainSource = readFileSync(mainFile, "utf8");
const mainRequire = createRequire(mainFile);

/** Decline the single-instance lock so normal boot never spawns a server.
 * Then call the REAL createWindow with a stub Electron API and inspect its
 * constructor options. No rewritten copy of the production logic. */
function windowOptions(env: Record<string, string> = {}) {
	const win = shellWindow(env, 'createWindow("http://127.0.0.1:9000")');
	// The options originate in a VM realm; normalize prototypes for assertions.
	return JSON.parse(JSON.stringify(win.options));
}

function shellWindow(env: Record<string, string>, call: string, extra: Record<string, unknown> = {}) {
	class FakeWindow {
		constructor(readonly options: unknown) {}
		urls: string[] = [];
		throttled: boolean[] = [];
		handlers: Record<string, () => void> = {};
		webContents = { on() {}, setWindowOpenHandler() {}, setBackgroundThrottling: (on: boolean) => void this.throttled.push(on) };
		// As Electron's: a promise, rejected when a later load cuts it short.
		loadURL(url: string) {
			this.urls.push(decodeURIComponent(url));
			return Promise.resolve();
		}
		once(event: string, handler: () => void) {
			this.handlers[event] = handler;
		}
		isDestroyed() {
			return false;
		}
	}
	const electron = {
		app: { setName() {}, getPath: () => "/fixture/LearnHarness", setPath() {}, requestSingleInstanceLock: () => false, quit() {} },
		BrowserWindow: FakeWindow,
		session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
	};
	const context = {
		require: (id: string) => id === "electron" ? electron : mainRequire(id),
		process: { argv: [], env, on() {} },
		__dirname: dirname(mainFile),
	};
	runInNewContext(mainSource, context, { filename: mainFile });
	return runInNewContext(call, Object.assign(context, extra)) as FakeWindow;
}

describe("desktop window chrome", () => {
	it("centres the traffic lights in the window's 52pt band, in a sandboxed window", () => {
		const options = windowOptions();
		assert.equal(options.titleBarStyle, "hiddenInset");
		assert.deepEqual(options.trafficLightPosition, { x: 16, y: 19 }, "T3 Code's 52 / 2 - 7 (Edo, 11 Dec 2026)");
		assert.deepEqual(options.webPreferences.additionalArguments, ["--lh-lights-centre=26"], "the renderer gets the lights' centre: 19 + 14 / 2, the band's centre");
		assert.equal(options.webPreferences.contextIsolation, true);
		assert.equal(options.webPreferences.sandbox, true);
		assert.equal(options.webPreferences.nodeIntegration, false);
	});

	it("paints its frame and the Opening line before the server answers, unthrottled until it first shows", async () => {
		let serverUp = () => {};
		const until = new Promise<void>((resolve) => (serverUp = resolve));
		const win = shellWindow({}, 'createWindow("http://127.0.0.1:9000", { until })', { until });
		assert.equal((win.options as { webPreferences: { backgroundThrottling: boolean } }).webPreferences.backgroundThrottling, false);
		assert.equal(win.urls.length, 1, "one page before the server is up");
		assert.match(win.urls[0] ?? "", /^data:text\/html.*Opening Chiron…/s);
		assert.match(win.urls[0] ?? "", /background:#141414/, "the theme's background, the frame's own");
		win.handlers.show?.();
		assert.deepEqual(win.throttled, [true], "throttled again once shown, as any window");
		serverUp();
		await until;
		await new Promise((resolve) => setImmediate(resolve));
		assert.deepEqual(win.urls.slice(1), ["http://127.0.0.1:9000"], "the app's page once the server is up");
	});

	it("preload exposes its small API without exposing Node/Electron to the renderer", () => {
		let bridge: Record<string, unknown> = {};
		const context = {
			require: () => ({
				contextBridge: {
					exposeInMainWorld(name: string, api: Record<string, unknown>) {
						assert.equal(name, "lh");
						bridge = api;
					},
				},
				ipcRenderer: { on() {} },
			}),
			// A sandboxed preload's process carries the window's arguments.
			process: { argv: ["electron", "--lh-lights-centre=26"] },
		};
		runInNewContext(readFileSync(new URL("../electron/preload.cjs", import.meta.url), "utf8"), context);
		assert.deepEqual(Object.keys(bridge).sort(), [
			"expandWindow", "getZoom", "lightsCentre", "notify", "onInUse", "onOpen", "onResume", "onZoom", "pathForFile", "pickFolder",
		]);
		assert.equal(bridge.lightsCentre, 26);
	});
});

describe("desktop packaging policy", () => {
	const yaml = require("js-yaml") as { load(source: string): Record<string, any> };
	const config = yaml.load(readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8"));

	it("configuration is accepted by the INSTALLED electron-builder schema", async () => {
		const { validateConfiguration } = require("app-builder-lib/out/util/config/config.js");
		await validateConfiguration(config, { isEnabled: false });
	});

	it("ships only the Mac arm64 dmg", () => {
		assert.deepEqual(config.mac.target, [
			{ target: "dmg", arch: ["arm64"] },
		]);
		for (const platform of ["win", "nsis", "linux"]) assert.equal(platform in config, false, platform);
		assert.equal(config.publish, null, "no update feed: the fork ships no releases");
	});
});

describe("workflow action versions", () => {
	type Step = { uses?: string; with?: Record<string, unknown> };
	type Workflow = { jobs: Record<string, { steps: Step[] }> };
	const yaml = require("js-yaml") as { load(source: string): Workflow };

	it("the journal CI uses supported Action runtimes without changing the app's Node 26", () => {
		const workflow = yaml.load(readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8"));
		const expected = ["actions/checkout@v7", "actions/setup-node@v7", "actions/setup-python@v6"];
		const observed = new Set<string>();
		for (const [name, job] of Object.entries(workflow.jobs)) {
			if (name === "chiron") continue; // the new app's job, with a Node of its own
			for (const step of job.steps) {
				if (!step.uses) continue;
				assert.ok(expected.includes(step.uses), `unexpected Action reference: ${step.uses}`);
				observed.add(step.uses);
				if (step.uses === "actions/setup-node@v7") {
					assert.equal(step.with?.["node-version"], "26");
					assert.equal(step.with?.cache, "npm");
				}
			}
		}
		assert.deepEqual([...observed].sort(), expected.sort());
	});
});

describe("journal CI standalone job", () => {
	type Step = { run?: string; env?: Record<string, string> };
	type Workflow = { jobs: Record<string, { steps: Step[]; "runs-on": string; strategy?: unknown }> };
	const yaml = require("js-yaml") as { load(source: string): Workflow };
	const job = yaml.load(readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")).jobs.standalone;

	it("runs the native renderer tests in Electron's Node and boot-smokes the payload under Electron", () => {
		assert.ok(job);
		const native = job.steps.find(step => step.run?.includes("pdf-native-render.test.ts"));
		assert.ok(native?.run?.startsWith("npx electron --import tsx --test "));
		assert.equal(native?.env?.ELECTRON_RUN_AS_NODE, "1");
		assert.ok(job.steps.some(step => step.run === "node scripts/smoke-server.mjs --electron"));
		assert.equal(job["runs-on"], "macos-15");
		assert.equal(job.strategy, undefined, "one Mac leg, no platform matrix");
	});
});

