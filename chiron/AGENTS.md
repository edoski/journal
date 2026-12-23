# Chiron

Read `README.md` first: its five rules decide every question here.

- `src/api.ts` is the contract between the window and the rest. `core/` is plain functions over the record, `tutor/` talks to Claude, `window/` draws. `main.ts` only connects them.
- The window asks for a whole screen by its address (`home`, `course` or `course/topic`) and hears one thing about it, `changed`: then it asks again. A reply that grows sends it too, so there is no second way for words to arrive.
- A new fact is a new kind of event in `core/log.ts`. Levels, dates and what a page shows are worked out from events, never stored.
- A course changes in one way: the tutor sends what changes, and `core/course.ts` applies it to the course as it is, checks it, and writes the line he reads. A folder's files go the same way, from `tutor/maps.ts`. What a date changes is in `core/exam.ts`.
- Calm means well made, not sparse. When a useful fact could be hidden or shown quietly, show it quietly: status, progress, icons and visible keys belong here, and every screen is finished down to its details.
- The app says "he" of its one learner and "today", never "tonight", on purpose.
- Only invented courses in code, tests and comments: the repository is public.
- Run the app only through `test/drive.ts`, which keeps it off his screen, and look at it with `app.shot`. Never point a run at his real folder, and never use a browser tab.
- A bug gets a journey that fails first. A change of prompt or model also gets the README's eight checks.
- Finish with `python3 tools/check.py chiron` from the repository's root, on a Mac: the app needs one.
- One study loop, with nothing for him to maintain. Work in the background starts from an event, never a timer, and a day he was promised moves only when he studies.
- No settings, no flags, no code for old versions. Prefer deleting to adding.
