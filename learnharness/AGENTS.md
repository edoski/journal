# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

# No guessing

All design authority belongs to the human. **Never guess a design or implementation decision.** If anything is ambiguous — naming, behavior, data shapes, UX, defaults, scope boundaries, prompt wording — STOP and ask with the ask-user-question tool before proceeding. If you are "a little unsure," you are unsure: ask. A wrong guess is far more expensive than a question. Ask early, ask specific, one question per call.

Concretely: first investigate and plan rigorously (asking the user design questions along the way), get the plan approved by the user, and only then implement. Implementation should be mechanical execution of an approved plan — not interpretation.

# Checking the UI

Edo uses the Mac app, so every UI check, test and council lens looks at the app's own Electron window, never a browser (Edo, 11 Dec 2026: "do all testing and quality from the desktop app's point of view"). The browser layout differs where it matters: the traffic lights, the drag band and the sidebar's toggle exist only in the Mac app. Keep the browser for developers' own work.

- **Driving it:** `lease run --ports CDP,PORT -- sh -c 'node scripts/desktop-driver/driver.mjs --world <scratch folder> --cdp $CDP --port $PORT --lights'` (on a machine without `lease`, any free ports) builds the production app when the source changed since its last build, seeds the demo world in `<scratch folder>` on first use (the Logbook adapter's `serve.mjs --prepare`), starts it as the Spotlight launcher does, and prints one JSON line (`cdp`, `control`, `url`, the window's size and the traffic lights' box) once the window has loaded. Drive the window with `puppeteer.connect({ browserURL: "http://127.0.0.1:<cdp>" })`; `POST http://127.0.0.1:<control>/size?width=&height=` and `/zoom?factor=` resize and zoom it as the Mac does. SIGTERM stops everything it started.
- **Never on Edo's screen:** on a Mac the window is transparent, click-through and off-screen, and posts no notifications; never pass `--show` on his Mac, never open his own Chiron, and never point `--world` at his data.
- **The real lights are not in a screenshot:** AppKit draws them outside the page. `--lights` draws a stand-in exactly where the window's settings put them (`electron/window-frame.cjs`); it is always on on Linux.
- **Linux (the box):** the same command runs under `xvfb-run`, in the Mac chrome mode: the layout the Mac shows, with the lights' stand-in, so the Mac's geometry can be checked there.
- **Tests:** `launchShell` in `scripts/desktop-driver/client.mjs` opens any page (e.g. `servePage` in `tests/helpers/browser-shell.ts`) in the real shell; `tests/mac-window-chrome.test.ts` is the model.
