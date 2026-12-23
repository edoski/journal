// Preloaded by drive.ts and never shipped: the app runs, but nothing of it reaches his screen or takes his keys.
process.on("uncaughtException", (e) => {
  console.error(e); // without a listener Electron opens an alert and waits for a click
  process.exit(1);
});
const { ChildProcess } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const net = require("node:net");
const { app, BrowserWindow, dialog, Menu, Notification } = require("electron");

// speed.test.ts reads when the app first started a process or used the network.
for (const [of, name] of [
  [ChildProcess.prototype, "spawn"],
  [net.Socket.prototype, "connect"],
]) {
  const real = of[name];
  of[name] = function (...args) {
    console.log(`[${name} ${Date.now()}]`);
    return real.apply(this, args);
  };
}

app.setActivationPolicy("prohibited");
Notification.isSupported = () => false;
Notification.prototype.show = function () {
  console.log(`[notification] ${this.body}`);
};
dialog.showErrorBox = (...said) => console.error(...said);
// The folder a test picks: its path, in a file of the test's own.
const picks = `${process.env.HOME}/../picks`;
dialog.showOpenDialog = async () => ({
  filePaths: existsSync(picks) ? [readFileSync(picks, "utf8")] : [],
});
const away = (win) => {
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.setFocusable(false);
  win.setPosition(-100_000, 0); // as far off the left edge as AppKit allows
};
BrowserWindow.prototype.show = function () {
  away(this);
  this.showInactive();
  away(this); // AppKit moves a window only once it is shown
};
BrowserWindow.prototype.focus = () => {};
app.focus = () => {};
process.on("SIGTERM", () => app.quit()); // ⌘Q, for a window that takes no keys
app.on("browser-window-created", (_, win) => {
  away(win);
  win.on("show", () => away(win));
});
process.stdin.on("end", () => process.exit()); // the driver is gone, however it went
// It picks an account by name. The menu itself is on his screen, so it is never opened.
process.stdin.on("data", (name) => {
  app.emit("did-become-active");
  const { submenu } = Menu.getApplicationMenu().items.find((x) => x.label === "Account");
  submenu.items.find((x) => x.label === String(name))?.click();
  const { items } = Menu.getApplicationMenu().items.find((x) => x.label === "Account").submenu;
  console.log(`[account ${JSON.stringify(items.map((x) => [x.label, x.checked]))}]`);
});
