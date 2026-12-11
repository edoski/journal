# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

# No guessing

All design authority belongs to the human. **Never guess a design or implementation decision.** If anything is ambiguous — naming, behavior, data shapes, UX, defaults, scope boundaries, prompt wording — STOP and ask with the ask-user-question tool before proceeding. If you are "a little unsure," you are unsure: ask. A wrong guess is far more expensive than a question. Ask early, ask specific, one question per call.

Concretely: first investigate and plan rigorously (asking the user design questions along the way), get the plan approved by the user, and only then implement. Implementation should be mechanical execution of an approved plan — not interpretation.

# Running Chiron

On an agent machine (Edo's Mac, the OVH box) the app, the desktop app and their ports come only through `lease`, from the repository's `lease.toml`. Never pick a port or seed a world by hand. Settling the thread deletes every lease it got; `lease stop <lease>` sheds one until the next get, `lease rm <lease>` deletes it.

- **The app:** `lease get app day=2026-11-08` runs `next dev` on this checkout's code against a demo world of its own, seeded from the Logbook's seed (`LH_DEMO_SEED` names another) with T3's Claude accounts shared into it, and prints `WEB`. `day` pins today for the app and the engine; it defaults to the seed's 8 Nov. Edits reload live. One runs per checkout: for another day, `lease rm` it and get it again.
- **The desktop app:** `lease get desktop` (with `day=` too) builds the production server as the packaged app runs it, again whenever the source changed, starts it and opens the app's own Electron shell against it, and prints `CDP` (`puppeteer.connect({ browserURL: CDP })`) and `WEB`. On Linux the shell runs under `xvfb-run`. On a Mac its window shows until the desktop driver's hidden shell lands, so never get it on Edo's Mac before then.
