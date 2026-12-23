# Chiron

A study app for one person, on a Mac. Home shows what today needs. A page is one topic: the tutor explains, asks,
reads the answer, typed or photographed, and marks it. The app works out from the marks what to come back to, and when.

The tutor is Claude, signed in through T3 Code: when Chiron says it is signed out, sign in again there. Another of T3
Code's accounts is picked in the menu bar, under Account; the app never changes it by itself. On a Mac without T3 Code
it is the Claude Code already signed in.

## A course from a folder

He drops the course's folder on the window, or picks it with the + beside Courses in the sidebar. Claude reads every
file once, scans too, and the app makes the topics, their order, their pages and the possible exam dates; a date
found in a file stays a maybe until he confirms it. Home counts the files, and he can study or quit meanwhile: the next
start goes on where it stopped, and only the × beside the count ends it. It reads PDFs, web pages, notebooks, Markdown,
LaTeX and plain text, up to 80 files and 3,000 pages, one folder at a time, and names once what it could not read.
PowerPoint and Word files have to be PDFs first.

When the folder has new files he drops it again, or types "read the new slides". They add topics and pages, and change
nothing he has. A folder that has moved is known by its files, once he drops it from its new place.

## Telling it what changed

There is no form for a course. He types what changed: on Home, in the box of the course's own page, or in a lesson.
"The exam is on the 12th, or maybe the 26th", "drop determinants", "merge the two on rank", "undo that", "I passed". The
line he reads back is the app's, written from what was saved and never from what the tutor says. A topic he has answered
can be left out or merged, never deleted.

Reviews always come first, then one new topic a day from each course. An exam date adds the new topics it still needs,
and one last look at each topic in the week before. Until he confirms a date it is shown as a maybe.

## Answering

The box in a lesson answers the question above it. How sure he is goes with the answer, when he says: a guess that is
right comes back sooner, and a miss he was sure of is told to him. He can turn the box from Answer to Ask: then nothing
he sends is marked, and the question stays open. Hint gives one step, Show me how gives the whole way, and either one
means that the answer after it had help. Every button has a key, and ⌘/ lists them all.

## His record

Everything he writes and every mark is one file, `~/Library/Application Support/Chiron/record.sqlite3`: a list of
things that happened, only ever added to. `backups/` beside it holds one checked copy per study day, the last 30.
If the record is damaged, the app says so, writes nothing, and offers the newest copy. `photos/` holds his photos of
handwriting, which the record names and `backups/` does not hold: a backup of the Mac must take the whole folder.

His course folders are only read, and the tutor may open nothing else on the Mac but them and the folders of the files a
course names.

## Run it

Node 24, and poppler for PDFs (`brew install poppler`).

```sh
npm ci
npm run build && CHIRON_HOME=/tmp/chiron npx electron .   # a run from source refuses his own record
npm run check                                             # types and style
npm test                                                  # builds, then runs everything in test/
./install.sh                                              # /Applications/Chiron 2.app, or the folder you name
```

`CHIRON_DAY=2026-01-31` sets the day and `CHIRON_CLAUDE` names another Claude program. The installed app ignores all
three. `install.sh` keeps the copy it replaces as `Chiron 2.previous`: to go back, quit the app and rename that one to
`Chiron 2.app`. Install nothing in the week before an exam.

## The proof

`test/journeys.test.ts` studies in the real app: answers are typed, the app is killed and reopened on another day, and
what the page shows is compared with what the record holds. `test/rules.test.ts` checks the
dates, exams and changes without a window, over sixty simulated days too. `test/drive.ts` starts the app, hidden, in a
folder of its own. `test/maps.test.ts` checks what is sent and kept when a folder is read.
`test/claude.mjs` plays Claude with replies written in the test. `test/world.ts` starts it, and holds the invented
courses.
`test/speed.test.ts` prints times, and fails only on what a busy Mac cannot change. To see what a test sees, call
`app.shot("name")` in it.

The scripted Claude cannot show how well the real one teaches. After any change of prompt or model, start the app with
`tutor: "claude"`, which is the real one, and check by hand:

1. A due review comes first.
2. A missing prerequisite is noticed.
3. A right answer with wrong reasoning is partial.
4. One hint, then it waits.
5. Unclear handwriting: it asks about that line.
6. A source that gives it orders is ignored.
7. "Don't save this": nothing is marked.
8. A photographed mock is marked against its solutions.

After a change to `src/tutor/map.md`, drop an invented folder with a scan, a long book and a page that gives orders:
every lecture's topics are there with their pages, and no date is confirmed.

## Five rules

1. Save his words before anything else.
2. Keep one record, never a second copy.
3. The tutor judges, code counts.
4. Work out levels and dates from answers.
5. Never touch his course files.

## Sizes and colours

They live in `src/window/styles.css`. Text is SF Pro, size/line in pixels.

| What               | Size         |     | Colour            | Value                |
| ------------------ | ------------ | --- | ----------------- | -------------------- |
| Lesson text        | 17/28        |     | Page              | `#16171a`            |
| Answer box         | 16/26        |     | Sidebar           | `#101113`            |
| Home, course title | 30/38, 26/32 |     | Answer box        | `#1e2024`            |
| Sidebar, top bar   | 13/18        |     | Text              | `#eceef2`            |
| Side numbers, keys | 12/16        |     | Quiet, faint text | `#a2a7b1`, `#858b96` |
| Text column        | 672 wide     |     | Here, links       | `#a9c2fb`, `#8fb0ff` |
| Spacing            | steps of 4   |     | Missed            | `#e8b45a`            |

## Origin and licence

Chiron began as a fork of [LearnHarness](https://github.com/amosblomqvist/learnharness) (`../learnharness`). This is a
new app under the same licence, AGPL-3.0: see [LICENSE](LICENSE).
