/**
 * The Mac window's top-left as one thing, measured in the app's own Electron
 * shell (electron/main.cjs, hidden: scripts/desktop-driver), not in a browser
 * dressed as the Mac app (Edo, 11 Dec 2026: "the sidebar UI/UX is messed up
 * due to the red, yellow and green macOS dots top left of the window").
 *
 * Two fixes (19 and 23 Nov) each placed one piece. Measured on d1528b25 the
 * pieces still disagreed: the lights sat 4pt under the band's centre (y 23
 * to 37 in a 52pt band), and the sidebar's toggle jumped between states:
 * folded, beside the lights at x 90, y 16; open, down in Home's row at x 219,
 * y 62, under an empty band. T3 Code (pingdotgg/t3code, DesktopWindow.ts and
 * AppSidebarLayout.tsx) centres its lights in the 52pt band (y = 26 - 7) and
 * keeps one toggle 90pt in, level with them, open or folded.
 *
 * The lights' box comes from the window itself (`getWindowButtonPosition`
 * on a Mac; on Linux, the "Mac chrome" mode, from the same settings).
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Page } from "puppeteer-core";
import { launchShell } from "../scripts/desktop-driver/client.mjs";
import { servePage } from "./helpers/browser-shell.ts";

/** The window's band, in points: the page bands' 52px, physical in the Mac app. */
const BAND = 52;
const WIDTHS = [1512, 1280, 1160];
const ZOOMS = [1, 1.25];

type Box = { left: number; right: number; top: number; bottom: number };
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const centre = (b: Box) => (b.top + b.bottom) / 2;

let served: Awaited<ReturnType<typeof servePage>>;
let shell: Awaited<ReturnType<typeof launchShell>>;
before(async () => {
	served = await servePage({ entry: "tests/helpers/window-page-page.tsx" });
	shell = await launchShell({ url: `${served.origin}/?open=1`, lights: false });
});
after(async () => {
	await shell?.close();
	await served?.close();
});

/** Every interactive element shown, its box in points, whether a click at its centre reaches it, and its drag region. */
const measure = (page: Page, zoom: number) =>
	page.evaluate((zoom: number) => {
		const pt = (b: DOMRect) => ({ left: b.left * zoom, right: b.right * zoom, top: b.top * zoom, bottom: b.bottom * zoom });
		const controls = [...document.querySelectorAll("button, a[href], input, select, textarea, [role=button], [role=tab]")]
			.filter((el) => !el.closest("[inert]") && getComputedStyle(el).visibility === "visible")
			.map((el) => ({ el, b: el.getBoundingClientRect() }))
			.filter(({ b }) => b.width > 0 && b.height > 0)
			.map(({ el, b }) => {
				const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
				const style = getComputedStyle(el);
				return {
					name: el.getAttribute("aria-label") ?? el.textContent!.trim().slice(0, 40),
					box: pt(b),
					hit: !!hit && (hit === el || el.contains(hit)),
					region: style.getPropertyValue("app-region") || style.getPropertyValue("-webkit-app-region"),
				};
			});
		return {
			macApp: document.documentElement.classList.contains("lh-electron"),
			state: document.querySelector("main")!.dataset.sidebar,
			controls,
		};
	}, zoom);

describe("the Mac window's top-left: the traffic lights, the sidebar's head, its toggle and the drag band", () => {
	it("the window's settings centre the lights in the band, as T3 Code does", async () => {
		const { lights } = await shell.state();
		assert.equal(centre(lights), BAND / 2, `the lights (y ${lights.top} to ${lights.bottom}) are centred in the ${BAND}pt band`);
	});

	for (const zoom of ZOOMS) {
		for (const width of WIDTHS) {
			it(`at ${width}pt wide, zoom ${zoom}: one toggle, in the same place open or folded, and nothing pressable under the lights or in the drag band`, async () => {
				await shell.resize(width);
				await shell.zoom(zoom);
				const { lights, width: shown } = await shell.state();
				assert.equal(shown, width, "the window took the width");
				/** The band left of the toggle, where the window is dragged: the lights and one light's width of air
				 *  past them, T3 Code's 90pt `--desktop-window-controls-inset`. */
				const dragBand: Box = { left: 0, top: 0, right: lights.right + lights.size, bottom: BAND };
				const toggles: Record<string, Box> = {};
				for (const state of ["open", "folded"] as const) {
					await shell.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
					await shell.page.goto(`${served.origin}/?open=${state === "open" ? 1 : 0}`, { waitUntil: "load" });
					await shell.page.waitForSelector('[data-slot="page-title"]');
					await shell.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
					const m = await measure(shell.page, zoom);
					assert.ok(m.macApp, "the preload's bridge marks the Mac app");
					assert.equal(m.state, state, `the sidebar is ${state}`);
					const toggle = m.controls.filter((c) => /^(Open|Close) sidebar$/.test(c.name));
					assert.equal(toggle.length, 1, `${state}: one sidebar toggle shown (${toggle.map((c) => c.name)})`);
					const t = toggle[0]!;
					toggles[state] = t.box;
					assert.ok(t.box.top >= 0 && t.box.bottom <= BAND, `${state}: the toggle stands in the band (y ${t.box.top} to ${t.box.bottom})`);
					assert.ok(Math.abs(centre(t.box) - centre(lights)) <= 0.5, `${state}: level with the lights (toggle centre ${centre(t.box)}, lights ${centre(lights)})`);
					for (const c of m.controls) {
						assert.ok(!overlaps(c.box, lights), `${state}: ${c.name} is clear of the traffic lights (x ${c.box.left} to ${c.box.right}, y ${c.box.top} to ${c.box.bottom})`);
						assert.ok(!overlaps(c.box, dragBand), `${state}: ${c.name} is clear of the drag band left of the toggle (x ${c.box.left} to ${c.box.right}, y ${c.box.top} to ${c.box.bottom})`);
						if (c.box.top < BAND) {
							assert.ok(c.hit, `${state}: ${c.name}, in the band, is what a click at its centre reaches`);
							assert.equal(c.region, "no-drag", `${state}: ${c.name}, in the band, takes the click, not the window's drag`);
						}
					}
				}
				assert.deepEqual(toggles.open, toggles.folded, "the toggle does not move when the sidebar opens or folds");
			});
		}
	}
});
