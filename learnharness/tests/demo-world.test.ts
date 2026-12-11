/** scripts/demo-world.mjs, lease's `world` step, empties only a world it made or an empty folder. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/demo-world.mjs", import.meta.url));

it("refuses a folder that holds files and no demo world, and leaves them", () => {
	const folder = mkdtempSync(path.join(tmpdir(), "lh-demo-world-"));
	try {
		writeFileSync(path.join(folder, "notes.md"), "his");
		const run = spawnSync(process.execPath, [script, folder], { encoding: "utf8" });
		assert.equal(run.status, 1);
		assert.match(run.stderr, /refusing: .* holds files and no demo world/);
		assert.ok(existsSync(path.join(folder, "notes.md")), "the folder's files are kept");
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});
