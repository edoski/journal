#!/usr/bin/env node
// Chiron's own Electron shell (electron/main.cjs) against a server already
// running, with DevTools on a given port: the `shell` step of lease.toml's
// `desktop` recipe, as the Spotlight launcher loads the shell against its own
// server (LH_DEV_URL: a server the shell does not start).
//   node scripts/desktop-shell.mjs --url <server> --cdp <port> --control <port> --user-data <folder> [--size 1512x949] [--lights]
// It runs the desktop driver's hidden shell (scripts/desktop-driver): on a Mac
// the window is transparent, click-through and off-screen, so nothing shows on
// Edo's screen; on Linux it runs under xvfb-run. --control is the driver's
// channel that sizes and zooms the window (POST /size?width=&height=,
// /zoom?factor=). --user-data names the shell's userData folder
// (LH_USER_DATA_DIR), never his; the shell adds "-dev" to it, as it does for
// any LH_DEV_URL. --lights draws the traffic lights' stand-in, always on Linux.
import { parseArgs } from "node:util";
import { launchShell } from "./desktop-driver/client.mjs";

const { values } = parseArgs({
	options: {
		url: { type: "string" },
		cdp: { type: "string" },
		control: { type: "string" },
		"user-data": { type: "string" },
		size: { type: "string", default: "1512x949" },
		lights: { type: "boolean", default: false },
	},
});
if (!values.url || !values.cdp || !values.control || !values["user-data"]) {
	console.error("usage: node scripts/desktop-shell.mjs --url <server> --cdp <port> --control <port> --user-data <folder> [--size 1512x949] [--lights]");
	process.exit(2);
}
const [width, height] = values.size.split("x").map(Number);

const shell = await launchShell({
	url: values.url,
	cdp: Number(values.cdp),
	control: Number(values.control),
	width,
	height,
	lights: values.lights || process.platform !== "darwin",
	userData: values["user-data"],
});
await shell.browser.disconnect();
console.log(JSON.stringify({ cdp: shell.cdp, control: shell.control, ...(await shell.state()) }));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => void shell.close().then(() => process.exit(0)));
const code = await shell.exited;
console.error(`the shell exited (${code})`);
process.exit(code ?? 1);
