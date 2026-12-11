/**
 * The desktop driver (scripts/desktop-driver): the app's own Electron shell,
 * hidden, driven over CDP, the one way to check the UI (AGENTS.md, "Checking
 * the UI"). It loads a page in the real window, with the preload's bridge,
 * and sizes and zooms the window as the Mac does.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import { launchShell } from "../scripts/desktop-driver/client.mjs";
import { servePage } from "./helpers/browser-shell.ts";

const { TRAFFIC_LIGHTS, LIGHT_SIZE } = createRequire(import.meta.url)("../electron/window-frame.cjs") as { TRAFFIC_LIGHTS: { x: number; y: number }; LIGHT_SIZE: number };

let served: Awaited<ReturnType<typeof servePage>>;
let shell: Awaited<ReturnType<typeof launchShell>>;
before(async () => {
	served = await servePage();
	shell = await launchShell({ url: `${served.origin}/?open=1`, width: 1280, height: 800, lights: true });
});
after(async () => {
	await shell?.close();
	await served?.close();
});

describe("the desktop driver", () => {
	it("opens the page in the app's own window, with the Mac app's bridge, at the size asked", async () => {
		const state = await shell.state();
		assert.equal(state.width, 1280);
		assert.ok(state.url.startsWith(served.origin), state.url);
		const page = await shell.page.evaluate(() => ({ bridge: typeof window.lh?.expandWindow, width: innerWidth, centre: window.lh?.lightsCentre }));
		assert.deepEqual(page, { bridge: "function", width: 1280, centre: TRAFFIC_LIGHTS.y + LIGHT_SIZE / 2 });
	});

	it("names the traffic lights' box from the window's settings, and draws their stand-in where they are", async () => {
		const { lights } = await shell.state();
		assert.deepEqual([lights.left, lights.top, lights.bottom], [TRAFFIC_LIGHTS.x, TRAFFIC_LIGHTS.y, TRAFFIC_LIGHTS.y + LIGHT_SIZE]);
		const dots = await shell.page.evaluate(() => [...document.querySelectorAll("#lh-driver-lights i")].map((el) => el.getBoundingClientRect().left));
		assert.deepEqual(dots, [0, 1, 2].map((i) => lights.left + i * (lights.size + lights.gap)));
		assert.equal(await shell.page.evaluate(() => getComputedStyle(document.getElementById("lh-driver-lights")!).pointerEvents), "none", "the stand-in never takes a click");
	});

	it("resizes and zooms the window as the Mac does: the page hears both", async () => {
		await shell.resize(1100);
		await shell.zoom(1.25);
		const page = await shell.page.evaluate(() => ({ width: innerWidth, zoom: document.documentElement.style.getPropertyValue("--lh-zoom") }));
		assert.deepEqual(page, { width: 1100 / 1.25, zoom: "1.25" });
		await shell.zoom(1);
	});
});
