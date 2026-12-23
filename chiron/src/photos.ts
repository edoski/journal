// His photos of handwriting: JPEGs in the data folder, the right way up and no larger than Claude looks at.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

// Run by the Mac's own `sips`, which reads HEIC. A camera only notes how it was held, and Claude ignores the note, so
// the page is turned here. It is drawn on white: ink exported without a background would be black on black.
const DRAW = `
const [photo] = sips.images;
const { typeIdentifier: type, Orientation } = photo.properties;
if (type && !/pdf|tiff/.test(type)) { // of these it would see only the first page
  const by = Math.min(1, 2000 / Math.max(photo.size.width, photo.size.height));
  const [w, h] = [photo.size.width, photo.size.height].map((n) => Math.round(n * by));
  const turns = { 3: 2, 6: 1, 8: 3 }[Orientation] || 0; // quarters, clockwise
  const page = turns % 2 ? new Canvas(h, w) : new Canvas(w, h);
  page.fillStyle = "white";
  page.fillRect(0, 0, page.width, page.height);
  page.translate(page.width / 2, page.height / 2);
  page.rotate((turns * Math.PI) / 2);
  page.drawImage(photo, -w / 2, -h / 2, w, h);
  new Output(page, "photo.jpg").addToQueue();
}`;

/** An id is only ever a name in this one folder. */
export const photoFile = (home: string, id: string) => join(home, "photos", `${basename(id)}.jpg`);

/** Its id, once it is on disk whole. Fails when it is not a picture. */
export async function addPhoto(home: string, picture: Uint8Array): Promise<string> {
  const work = mkdtempSync(join(tmpdir(), "chiron-photo-"));
  try {
    writeFileSync(join(work, "draw.js"), DRAW);
    writeFileSync(join(work, "picture"), picture);
    const said = ["-j", join(work, "draw.js"), join(work, "picture"), "-o", work];
    await promisify(execFile)("/usr/bin/sips", said, { timeout: 60_000 });
    const made = readFileSync(join(work, "photo.jpg"));
    const id = randomUUID();
    const file = photoFile(home, id);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.part`, made, { flush: true });
    renameSync(`${file}.part`, file);
    return id;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
