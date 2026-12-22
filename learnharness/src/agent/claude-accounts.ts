import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { CLAUDE_ACCOUNT_SIGNED_OUT, CLAUDE_SUBSCRIPTION, claudeProviderId, type ClaudeAccount } from "../core/contracts/claude.ts";
import type { ClaudeLaunch } from "./claude-cli.ts";

/** The Claude accounts the user set up in T3 Code (another app on the same
 * machine). The owner chose that LearnHarness reads T3 Code's stored setup
 * tokens; this is the only module that reads T3 Code's files or a Claude
 * Code config dir's `.claude.json`. A token is read at the moment a child
 * starts and goes only into that child's environment. */

const TOKEN_VAR = "CLAUDE_CODE_OAUTH_TOKEN";
const T3_DRIVER = "claudeAgent";
/** The instance T3 Code sets up itself, named after its driver. */
const T3_BUILT_IN = T3_DRIVER;

export type LoadedClaudeAccount =
	| (ClaudeAccount & { auth: "token"; instanceId: string; token: () => string })
	| (ClaudeAccount & { auth: "profile"; instanceId: string; configDir: string })
	| (ClaudeAccount & { auth: "default"; instanceId: string | null });

export interface ClaudeAccountPaths { t3Dir?: string; home?: string }

const b64url = (text: string) => Buffer.from(text, "utf8").toString("base64url");

function json(path: string): unknown {
	try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; }
}
const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;

function readEmail(configDir: string | null, home: string): string | null {
	const file = configDir === null ? join(home, ".claude.json") : join(configDir, ".claude.json");
	return text(record(record(json(file))?.oauthAccount)?.emailAddress);
}

function expandHome(path: string, home: string): string {
	return path === "~" ? home : path.startsWith("~/") ? join(home, path.slice(2)) : path;
}

function synthetic(home: string, notInT3: boolean): LoadedClaudeAccount {
	return { providerId: CLAUDE_SUBSCRIPTION.providerId, label: "Claude Code", email: readEmail(null, home), auth: "default", instanceId: null, ...(notInT3 ? { notInT3: true as const } : {}) };
}

/** T3 Code's Claude instances, enabled or not, each with the config dir it names (~/.claude when it names none). */
function claudeInstances(t3: string, home: string) {
	const instances = record(record(json(join(t3, "userdata", "settings.json")))?.providerInstances) ?? {};
	return Object.entries(instances).flatMap(([instanceId, raw]) => {
		const instance = record(raw);
		if (instance?.driver !== T3_DRIVER) return [];
		const homePath = text(record(instance.config)?.homePath);
		return [{ instanceId, instance, configDir: resolve(homePath === null ? join(home, ".claude") : expandHome(homePath, home)) }];
	});
}

/** Enabled `claudeAgent` instances from T3 Code's settings. Several may share
 * one config dir, so an account is named by its instance: only T3 Code's
 * built-in one, on the default home, has the original provider id. Without
 * it (or without T3 Code) a synthetic default account stands in: the plain
 * signed-in `claude`, as before accounts. */
export function loadClaudeAccounts({ t3Dir, home: homeArg }: ClaudeAccountPaths = {}): LoadedClaudeAccount[] {
	const home = homeArg ?? homedir();
	// Tests never see the machine's real T3 accounts or tokens unless they pass their own paths.
	const t3 = t3Dir ?? join(home, ".t3");
	const readT3 = t3Dir !== undefined || homeArg !== undefined || process.env.NODE_ENV !== "test";
	const defaultHome = resolve(home, ".claude");
	const instances = readT3 ? claudeInstances(t3, home) : [];
	const accounts: LoadedClaudeAccount[] = [];
	for (const { instanceId, instance, configDir } of instances) {
		if (instance.enabled !== true) continue;
		const isDefaultHome = configDir === defaultHome;
		const hasToken = Array.isArray(instance.environment) && instance.environment.some((entry) => record(entry)?.name === TOKEN_VAR);
		// A shared dir's email is its own sign-in's, not that of an account whose token decides who it is.
		const shared = instances.filter((other) => other.configDir === configDir).length > 1;
		const base = {
			providerId: claudeProviderId(isDefaultHome && instanceId === T3_BUILT_IN ? null : instanceId),
			label: text(instance.displayName) ?? instanceId,
			email: hasToken && shared ? null : readEmail(isDefaultHome ? null : configDir, home),
			instanceId,
		};
		if (hasToken) {
			const secret = join(t3, "userdata", "secrets", `provider-env-${b64url(instanceId)}-${b64url(TOKEN_VAR)}.bin`);
			accounts.push({ ...base, auth: "token", token: () => readToken(secret) });
		} else if (isDefaultHome) accounts.push({ ...base, auth: "default" });
		else accounts.push({ ...base, auth: "profile", configDir });
	}
	if (!accounts.some((account) => account.providerId === CLAUDE_SUBSCRIPTION.providerId)) accounts.unshift(synthetic(home, accounts.length === 0));
	return accounts;
}

function readToken(path: string): string {
	let token = "";
	try { token = readFileSync(path, "utf8").trim(); } catch { /* reported below */ }
	if (!token) throw new Error(CLAUDE_ACCOUNT_SIGNED_OUT);
	return token;
}

/** Every Claude Code config dir T3 Code names (enabled or not, token or
 * profile) plus an inherited CLAUDE_CONFIG_DIR: each holds an account's
 * credentials and transcripts, wherever the user put it. Reads only T3
 * Code's settings, never a `.claude.json`. */
export function claudeConfigDirs({ t3Dir, home: homeArg }: ClaudeAccountPaths = {}, env: Record<string, string | undefined> = process.env): string[] {
	const home = homeArg ?? homedir();
	const t3 = t3Dir ?? join(home, ".t3");
	const dirs = [...new Set(claudeInstances(t3, home).map(({ configDir }) => configDir))];
	const inherited = text(env.CLAUDE_CONFIG_DIR);
	return inherited === null ? dirs : [...dirs, resolve(expandHome(inherited, home))];
}

/** The client-safe view: no token, no paths. */
export function publicClaudeAccount({ providerId, label, email, auth, notInT3 }: LoadedClaudeAccount): ClaudeAccount {
	return { providerId, label, email, auth, ...(notInT3 ? { notInT3 } : {}) };
}

/** How a child runs on this account. A token account gets a private config
 * dir so the token is its only credential; the synthetic default inherits
 * the user's environment untouched (undefined). Throws when a token is unreadable. */
export function claudeLaunch(account: LoadedClaudeAccount, workDir: string): ClaudeLaunch | undefined {
	switch (account.auth) {
		case "token": {
			const token = account.token();
			const configDir = join(workDir, "accounts", b64url(account.instanceId));
			mkdirSync(configDir, { recursive: true, mode: 0o700 });
			return { token, configDir };
		}
		case "profile":
			return { configDir: account.configDir };
		case "default":
			return account.instanceId === null ? undefined : { configDir: undefined };
	}
}
