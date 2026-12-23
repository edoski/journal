// What becomes of a picture he adds, on the disk.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { addPhoto, photoFile } from "../src/photos.ts";
import * as w from "./world.ts";

const dir = fs.mkdtempSync(join(os.tmpdir(), "chiron-photos-"));
after(() => fs.rmSync(dir, { recursive: true }));
const [page, sideways, words] = ["page.png", "sideways.heic", "words.pdf"].map((name) =>
  join(dir, name),
) as [string, string, string];
const LINES = ["R2 - 3 R1 = (0 0)", "one pivot", "so rank A = 1"];
w.photo(page, LINES);
w.photo(sideways, LINES, true);
fs.writeFileSync(words, w.pdf(["Not a picture."]), "latin1");

/** Its size, the note of how it was held, and which quarter of it has the ink. */
function look(file: string) {
  const script = join(dir, "look.js");
  fs.writeFileSync(
    script,
    `const [i] = sips.images; const c = new Canvas(2, 2); c.drawImage(i, 0, 0, 2, 2);
const d = c.getImageData(0, 0, 2, 2).data; const light = [0, 4, 8, 12].map((n) => (d[n] + 256) % 256);
console.log(JSON.stringify([i.size.width, i.size.height, i.properties.Orientation || 1, light.indexOf(Math.min(...light))]));`,
  );
  const out = execFileSync("/usr/bin/sips", ["-j", script, file, "-o", dir], { encoding: "utf8" });
  return JSON.parse(out.slice(out.indexOf("["))) as number[];
}

test("a photo is kept the right way up, at most 2,000 pixels long, and only if it is one", async () => {
  const keep = async (file: string) => photoFile(dir, await addPhoto(dir, fs.readFileSync(file)));
  const [, , , ink] = look(page);
  assert.deepEqual(look(sideways).slice(0, 3), [4032, 3024, 6], "a camera on its side");
  assert.notEqual(look(sideways)[3], ink);
  for (const file of [page, sideways])
    assert.deepEqual(look(await keep(file)), [1500, 2000, 1, ink]);
  const small = join(dir, "small.png");
  execFileSync("/usr/bin/sips", ["-Z", "400", page, "--out", small], { stdio: "ignore" });
  assert.deepEqual(look(await keep(small)), [300, 400, 1, ink], "never made larger");

  const before = fs.readdirSync(join(dir, "photos"));
  const scan = join(dir, "scan.tiff");
  execFileSync("/usr/bin/sips", ["-s", "format", "tiff", page, "--out", scan], { stdio: "ignore" });
  for (const file of [words, scan])
    await assert.rejects(keep(file), "it would lose every page but the first");
  await assert.rejects(addPhoto(dir, Buffer.from("not a picture")));
  await assert.rejects(addPhoto(dir, new Uint8Array()));
  assert.deepEqual(fs.readdirSync(join(dir, "photos")), before);
  assert.equal(photoFile("/home", "../../secrets/key"), "/home/photos/key.jpg");
});
