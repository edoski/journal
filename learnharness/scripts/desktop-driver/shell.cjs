// The app's own Electron shell (electron/main.cjs), run for a check instead of
// for Edo: its window never shows on the screen and never takes focus, and a
// loopback control channel sizes and zooms it as the Mac's window would be.
// Started by scripts/desktop-driver/driver.mjs or client.mjs; never shipped.
//
// Environment (all set by the driver):
//   LH_DEV_URL            the server the window loads (as the Spotlight launcher runs it)
//   LH_USER_DATA_DIR      a scratch userData folder, never his
//   LH_DRIVER_CONTROL     the control channel's port on 127.0.0.1 (0: any)
//   LH_DRIVER_SIZE        the window's content size, "1512x949"
//   LH_DRIVER_LIGHTS      "1": draw the traffic lights' stand-in over the page
//   LH_DRIVER_SHOW        "1": a window on screen after all (a developer's own look)
//
// Hidden on a Mac: AppKit keeps every titled window at least partly on a
// screen, so the window is made fully transparent, click-through and moved
// off the left edge, and the app leaves the Dock. On Linux it runs under
// xvfb-run (client.mjs), where no one sees it, so it shows as it is: a
// transparent window there paints no frames.
const { app, BrowserWindow, Notification } = require("electron");
const http = require("node:http");
const path = require("node:path");
const { TRAFFIC_LIGHTS, LIGHT_SIZE } = require("../../electron/window-frame.cjs");

/** The gap between two lights, in points (measured in the running app, 16 Nov 2026). */
const LIGHT_GAP = 9;
const show = process.env.LH_DRIVER_SHOW === "1";
const hide = !show && process.platform === "darwin";
const [width, height] = (process.env.LH_DRIVER_SIZE || "1512x949").split("x").map(Number);
let zoom = 1;

if (!show) {
	// A check never posts a notification.
	try {
		Notification.isSupported = () => false;
	} catch {
		/* read-only: the window is never focused, so nothing is "away" either */
	}
}
if (hide) {
	app.dock?.hide();
	// Nor takes focus from what he is doing.
	BrowserWindow.prototype.show = function hiddenShow() {
		this.setOpacity(0);
		this.setIgnoreMouseEvents(true);
		this.showInactive();
		park(this);
	};
	BrowserWindow.prototype.focus = function noFocus() {};
}

/** At the checked size; on a Mac, off the left of every screen, as far as AppKit allows. */
function park(win) {
	win.setContentSize(width, height);
	if (!hide) return;
	win.setPosition(-100_000, win.getBounds().y);
}

/** The traffic lights' box in the window, in points: where the window's settings put them. */
function lights(win) {
	const at = process.platform === "darwin" && win?.getWindowButtonPosition ? (win.getWindowButtonPosition() ?? TRAFFIC_LIGHTS) : TRAFFIC_LIGHTS;
	return { left: at.x, top: at.y, right: at.x + 3 * LIGHT_SIZE + 2 * LIGHT_GAP, bottom: at.y + LIGHT_SIZE, size: LIGHT_SIZE, gap: LIGHT_GAP };
}

/** Three discs where AppKit draws the lights, physical under zoom as the
 *  real ones are; pointer-events none, so hit tests see the page beneath. */
function standInScript(box) {
	const dot = (i, colour) =>
		`<i style="position:absolute;left:calc(${box.left + i * (box.size + box.gap)}px / var(--lh-zoom, 1));top:calc(${box.top}px / var(--lh-zoom, 1));width:calc(${box.size}px / var(--lh-zoom, 1));height:calc(${box.size}px / var(--lh-zoom, 1));border-radius:50%;background:${colour};box-shadow:inset 0 0 0 0.5px rgb(0 0 0 / 0.25)"></i>`;
	const html = dot(0, "#ff5f57") + dot(1, "#febc2e") + dot(2, "#28c840");
	return `(() => { let el = document.getElementById("lh-driver-lights"); if (!el) { el = document.createElement("div"); el.id = "lh-driver-lights"; el.setAttribute("aria-hidden", "true"); el.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647"; document.documentElement.appendChild(el); } el.innerHTML = ${JSON.stringify(html)}; })()`;
}

/** The app's window: the one on the server's origin (the launcher's Updating window is a data: page). */
function appWindow() {
	const origin = new URL(process.env.LH_DEV_URL ?? "http://127.0.0.1").origin;
	return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith(origin));
}

function state(win) {
	const [contentWidth, contentHeight] = win.getContentSize();
	return { width: contentWidth, height: contentHeight, zoom, lights: lights(win), platform: process.platform, url: win.webContents.getURL() };
}

/** The control channel: GET /state, POST /size?width=&height=, POST /zoom?factor=. */
function control(ready) {
	const server = http.createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://x");
		const win = appWindow();
		const reply = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
		if (!win) return reply(503, { error: "no app window yet" });
		if (req.method === "POST" && url.pathname === "/size") {
			win.setContentSize(Number(url.searchParams.get("width")), Number(url.searchParams.get("height") ?? win.getContentSize()[1]));
		} else if (req.method === "POST" && url.pathname === "/zoom") {
			// As the View menu's zoom does (applyZoom, electron/main.cjs).
			zoom = Number(url.searchParams.get("factor"));
			win.webContents.setZoomFactor(zoom);
			win.webContents.send("lh:zoom", zoom);
		} else if (url.pathname !== "/state") return reply(404, { error: "unknown" });
		// The renderer's resize and zoom land before the reply: one frame later.
		void win.webContents.executeJavaScript("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))").then(() => reply(200, state(win)));
	});
	server.listen(Number(process.env.LH_DRIVER_CONTROL || 0), "127.0.0.1", () => ready(server.address().port));
}

app.on("browser-window-created", (_event, win) => {
	win.webContents.on("did-finish-load", () => {
		if (process.env.LH_DRIVER_LIGHTS === "1") void win.webContents.executeJavaScript(standInScript(lights(win)));
	});
	win.webContents.once("did-finish-load", () => {
		if (win !== appWindow()) return;
		park(win);
		control((port) => process.stdout.write(`LH_DRIVER_READY ${JSON.stringify({ control: port, ...state(win) })}\n`));
	});
});

require(path.join(__dirname, "..", "..", "electron", "main.cjs"));
