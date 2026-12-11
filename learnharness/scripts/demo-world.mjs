#!/usr/bin/env node
// Seeds Chiron's demo world into a folder of its own and lets it chat: the
// `world` step of lease.toml's `app` and `desktop` recipes (AGENTS.md,
// "Running Chiron"). The recipe names every path the app then reads, all
// inside the folder; this script only fills it.
//   node scripts/demo-world.mjs <world folder>
//
// 1. The world: the seed's own `seed.sh` plays a student's twelve weeks into
//    the folder, with the courses' calibrated arcs (SEED_ARCS=1), as every
//    Logbook environment does. The seed is the Logbook's
//    (~/.config/logbook/adapters/journal/seed) unless LH_DEMO_SEED names
//    another, as the app's tests read it. A folder seeded from this very seed
//    is kept; one seeded from another, or left half done, is seeded again.
// 2. The accounts: the world's HOME is its own, so the app sees no Claude
//    account there. T3 Code's setup-token accounts are shared into it, each
//    token file a link to T3's own so a renewed token is seen, and the seed's
//    keyless models move to the account claude-limits uses first. A choice
//    made in the app's settings is kept.
// Run with the caller's own HOME: it reads the seed and T3's settings there.
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SEED = process.env.LH_DEMO_SEED ?? path.join(os.homedir(), ".config", "logbook", "adapters", "journal", "seed");
const T3 = path.join(os.homedir(), ".t3", "userdata");
const TOKEN_VAR = "CLAUDE_CODE_OAUTH_TOKEN";

/** The interpreter with the engine's packages: the checkout's .venv, else its main worktree's. */
function enginePython() {
	const candidates = [path.join(REPO, ".venv", "bin", "python")];
	try {
		const common = execFileSync("git", ["-C", REPO, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
		candidates.push(path.join(path.dirname(common), ".venv", "bin", "python"));
	} catch {}
	return candidates.find((p) => fs.existsSync(p)) ?? null;
}

/** The seed's own files, hashed: a world seeded from other files is seeded again. */
function seedKey() {
	const hash = crypto.createHash("sha1");
	const files = fs.readdirSync(SEED, { recursive: true }).filter((f) => fs.statSync(path.join(SEED, f)).isFile());
	for (const f of files.sort()) hash.update(`${f}\0`).update(fs.readFileSync(path.join(SEED, f)));
	return hash.digest("hex");
}

function seed(world, python) {
	const done = path.join(world, ".seeded");
	const key = seedKey();
	if (fs.existsSync(done) && fs.readFileSync(done, "utf8") === key) return false;
	for (const entry of fs.readdirSync(world)) fs.rmSync(path.join(world, entry), { recursive: true, force: true });
	execFileSync("bash", [path.join(SEED, "seed.sh")], {
		env: { PATH: process.env.PATH, SB: world, ENGINE: REPO, PY: python, SEED_ARCS: "1" },
		stdio: ["ignore", "inherit", "inherit"],
	});
	fs.writeFileSync(done, key);
	return true;
}

const b64url = (text) => Buffer.from(text, "utf8").toString("base64url");

/** Settings names each account by its sign-in email: copy that one field of its .claude.json, never the file. */
function shareEmail(homePath, into) {
	const from = homePath ? path.resolve(homePath.replace(/^~(?=$|\/)/, os.homedir())) : os.homedir();
	let emailAddress;
	try {
		emailAddress = JSON.parse(fs.readFileSync(path.join(from, ".claude.json"), "utf8")).oauthAccount?.emailAddress;
	} catch {
		return;
	}
	if (typeof emailAddress !== "string" || !emailAddress) return;
	fs.mkdirSync(into, { recursive: true, mode: 0o700 });
	const file = path.join(into, ".claude.json");
	let config = {};
	try {
		config = JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		/* a new folder */
	}
	fs.writeFileSync(file, JSON.stringify({ ...config, oauthAccount: { ...config.oauthAccount, emailAddress } }));
}

/** The account to put the seed's keyless models on: the soonest weekly reset with quota left, else the first. */
function firstAccount(ids) {
	try {
		const limits = path.join(os.homedir(), ".local", "bin", "claude-limits");
		const readings = JSON.parse(execFileSync(limits, ["--json", "--cached"], { encoding: "utf8", timeout: 5000 }));
		const now = Date.now() / 1000;
		const usable = readings.filter((r) => ids.includes(r.id) && !r.error && r.pct_left > 0 && r.status !== "rejected");
		usable.sort((a, b) => (a.resets_at ?? Infinity) - (b.resets_at ?? Infinity) || b.pct_left - a.pct_left);
		if (usable[0] && (usable[0].resets_at ?? Infinity) > now) return usable[0].id;
	} catch {
		/* no readings */
	}
	return ids[0];
}

function shareClaude(world) {
	let instances;
	try {
		instances = JSON.parse(fs.readFileSync(path.join(T3, "settings.json"), "utf8")).providerInstances ?? {};
	} catch {
		return;
	}
	const shared = Object.entries(instances).filter(
		([, v]) => v?.driver === "claudeAgent" && v.enabled === true && (v.environment ?? []).some((e) => e?.name === TOKEN_VAR),
	);
	const home = path.join(world, "home");
	const userdata = path.join(home, ".t3", "userdata");
	const secrets = path.join(userdata, "secrets");
	fs.rmSync(secrets, { recursive: true, force: true });
	fs.mkdirSync(secrets, { recursive: true, mode: 0o700 });
	const providerInstances = {};
	for (const [id, v] of shared) {
		const name = `provider-env-${b64url(id)}-${b64url(TOKEN_VAR)}.bin`;
		fs.symlinkSync(path.join(T3, "secrets", name), path.join(secrets, name));
		const homePath = v.config?.homePath ? `~/.claude-${id}` : undefined;
		providerInstances[id] = { driver: "claudeAgent", enabled: true, displayName: v.displayName, environment: [{ name: TOKEN_VAR }], config: homePath ? { homePath } : {} };
		shareEmail(v.config?.homePath, homePath ? path.join(home, `.claude-${id}`) : home);
	}
	fs.writeFileSync(path.join(userdata, "settings.json"), JSON.stringify({ providerInstances }, null, 1));
	if (shared.length === 0) return;
	const first = firstAccount(shared.map(([id]) => id));
	const provider = instances[first].config?.homePath ? `claude-subscription-${first}` : "claude-subscription";
	const file = path.join(world, "data", "settings.json");
	const settings = JSON.parse(fs.readFileSync(file, "utf8"));
	let moved = false;
	for (const slot of Object.values(settings.models ?? {})) {
		if (slot?.model?.provider !== "anthropic") continue;
		slot.model.provider = provider;
		moved = true;
	}
	if (moved) fs.writeFileSync(file, JSON.stringify(settings, null, 1));
	console.log(`claude: ${shared.map(([id, v]) => v.displayName ?? id).join(", ")} shared${moved ? `; models on ${instances[first].displayName ?? first}` : ""}`);
}

const world = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!world || !fs.existsSync(world)) {
	console.error("usage: node scripts/demo-world.mjs <an existing world folder>");
	process.exit(2);
}
if (!fs.existsSync(path.join(SEED, "seed.sh"))) {
	console.error(`no demo world seed at ${SEED}: it lives in the Logbook's journal adapter, or set LH_DEMO_SEED`);
	process.exit(1);
}
const python = enginePython();
if (!python) {
	console.error(`no Python with the learning engine's packages in ${REPO}/.venv or its main worktree's; fix: ln -sfn ~/dev/python/journal/.venv ${REPO}/.venv`);
	process.exit(1);
}
const started = Date.now();
console.log(seed(world, python) ? `seeded the demo world in ${Date.now() - started} ms` : "the demo world is already seeded from this seed");
shareClaude(world);
