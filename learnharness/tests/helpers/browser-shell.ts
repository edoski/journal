/** The app's frame in a real Chrome (puppeteer-core and the system Chrome):
 *  tests/helpers/app-shell-page.tsx bundled with esbuild, the app's
 *  stylesheet compiled for every class the bundle carries, served from a
 *  local server. A page opens as one of three windows: a plain browser, T3
 *  Code's preview (an Electron browser with no LearnHarness bridge), or the
 *  Mac app (its preload's bridge, `window.lh`, there before the page runs). */
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { compile, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { resolveChromeExecutablePath } from "../../src/agent/subagents/headless.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { TRAFFIC_LIGHTS: lights, LIGHT_SIZE: lightSize } = createRequire(import.meta.url)("../../electron/window-frame.cjs") as { TRAFFIC_LIGHTS: { x: number; y: number }; LIGHT_SIZE: number };
/** The traffic lights' centre in the Mac app, from electron/window-frame.cjs. */
export const LIGHTS_CENTRE = lights.y + lightSize / 2;
/** The three traffic lights' box in the Mac app, in points: 14pt lights 9pt apart (electron/window-frame.cjs). */
export const LIGHTS = { left: lights.x, top: lights.y, right: lights.x + 3 * lightSize + 2 * 9, bottom: lights.y + lightSize };

/** T3 Code's preview: Electron's Chrome, as its user agent says. */
const T3_PREVIEW_UA =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) t3code/0.0.0 Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36";

export type Window = "browser" | "t3-preview" | "mac-app";

export interface Shell {
	/** `width`: the window's width in points (1512 by default, Edo's); `zoom`: the Mac app's ⌘± factor, which
	 *  scales every CSS px while the traffic lights stay where AppKit draws them. */
	open(window: Window, options?: { sidebar?: "open" | "folded"; reducedMotion?: boolean; search?: string; width?: number; zoom?: number }): Promise<Page>;
	close(): Promise<void>;
}

/** Serves `entry`, a page bundled with the app's stylesheet (the app's frame
 *  by default), at `origin`. The Mac app's checks load it in the app's own
 *  Electron shell (scripts/desktop-driver/client.mjs); `startShell` in Chrome. */
export async function servePage({ entry = "tests/helpers/app-shell-page.tsx", sheets = [] }: { entry?: string; sheets?: string[] } = {}): Promise<{ origin: string; close(): Promise<void> }> {
	const bundle = await build({
		entryPoints: [`${root}${entry}`],
		bundle: true,
		write: false,
		format: "esm",
		platform: "browser",
		jsx: "automatic",
		tsconfig: `${root}tsconfig.json`,
		define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
		loader: { ".css": "empty" },
		logLevel: "error",
	});
	const js = bundle.outputFiles[0]!.text;
	const classes = new Scanner({}).scanFiles([{ content: js, extension: "js" }]);
	const compiler = await compile(readFileSync(`${root}app/globals.css`, "utf8"), { base: `${root}app/`, onDependency() {} });
	// `sheets`: stylesheets the app's layout loads before its own (KaTeX's), by path from the app's root.
	const css = sheets.map((sheet) => readFileSync(`${root}${sheet}`, "utf8")).join("\n") + optimize(compiler.build(classes)).code;
	const html = '<!doctype html><html lang="en" class="dark"><head><link rel="stylesheet" href="/shell.css"></head><body class="min-h-dvh antialiased"><div id="root"></div><script type="module" src="/shell.js"></script></body></html>';
	const server: Server = createServer((req, res) => {
		const path = new URL(req.url ?? "/", "http://x").pathname;
		const [type, body] = path === "/" ? ["text/html", html] : path === "/shell.js" ? ["text/javascript", js] : path === "/shell.css" ? ["text/css", css] : [null, null];
		// KaTeX's sheet asks for its fonts beside it (`fonts/…`), as the app's bundled sheet serves them, so a formula is
		// measured in its own glyphs, not a fallback's.
		const font = /^\/fonts\/(KaTeX_[\w-]+\.woff2)$/.exec(path)?.[1];
		if (type === null && font && sheets.some((sheet) => sheet.includes("katex"))) {
			res.writeHead(200, { "content-type": "font/woff2" }).end(readFileSync(`${root}node_modules/katex/dist/fonts/${font}`));
			return;
		}
		if (type === null) {
			// The sidebar's reads: no server, so each fails as an offline app's would.
			res.writeHead(404).end();
			return;
		}
		res.writeHead(200, { "content-type": type }).end(body);
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return { origin, close: () => new Promise<void>((done) => server.close(() => done())) };
}

/** `entry`, the page to bundle (the app's frame by default), and `ready`,
 *  the selector its first frame shows. */
export async function startShell({ entry = "tests/helpers/app-shell-page.tsx", ready = '[data-testid="sidebar"]', sheets = [] }: { entry?: string; ready?: string; sheets?: string[] } = {}): Promise<Shell> {
	const { origin, close } = await servePage({ entry, sheets });
	const executablePath = resolveChromeExecutablePath();
	if (!executablePath) throw new Error("No Chrome: install Google Chrome or set CHROME_PATH");
	const browser: Browser = await puppeteer.launch({ executablePath, headless: true, args: ["--force-device-scale-factor=1"] });

	return {
		async open(window, { sidebar = "folded", reducedMotion = false, search = "", width = 1512, zoom = 1 } = {}) {
			const page = await browser.newPage();
			await page.setViewport({ width: Math.round(width / zoom), height: Math.round(982 / zoom), deviceScaleFactor: zoom });
			// tsx names a test's functions with an `__name` helper, which a
			// function sent to page.evaluate carries into the page.
			await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
			if (window !== "browser") await page.setUserAgent({ userAgent: T3_PREVIEW_UA });
			if (window === "mac-app") {
				await page.evaluateOnNewDocument((centre: number, factor: number) => {
					(globalThis as unknown as { lh: unknown }).lh = { expandWindow() {}, onZoom: () => () => {}, getZoom: async () => factor, lightsCentre: centre };
				}, LIGHTS_CENTRE, zoom);
			}
			await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }]);
			await page.goto(`${origin}/?open=${sidebar === "open" ? 1 : 0}${search}`, { waitUntil: "load" });
			await page.waitForSelector(ready);
			// The provider's mount effects: the Mac app's class, then motion on.
			await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
			return page;
		},
		async close() {
			await browser.close();
			await close();
		},
	};
}
