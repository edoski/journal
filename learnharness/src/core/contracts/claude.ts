/** Client-safe shapes for the Claude subscription provider. LearnHarness drives
 * the user's own Claude Code CLI, one provider per Claude account; no shape
 * here ever carries a Claude credential. */
export const CLAUDE_SUBSCRIPTION = { providerId: "claude-subscription", label: "Claude" } as const;

const ACCOUNT_PREFIX = `${CLAUDE_SUBSCRIPTION.providerId}-`;

/** T3 Code's built-in account (or the plain `claude` standing in for it, null
 * here) keeps the original id, so settings and sessions saved before accounts
 * existed still resolve; every other account is suffixed with its instance id. */
export function claudeProviderId(instanceId: string | null): string {
	return instanceId === null ? CLAUDE_SUBSCRIPTION.providerId : `${ACCOUNT_PREFIX}${instanceId}`;
}

export function isClaudeProvider(provider: string | undefined): boolean {
	return provider === CLAUDE_SUBSCRIPTION.providerId || provider?.startsWith(ACCOUNT_PREFIX) === true;
}

export type ClaudeConnection =
	| { state: "connected"; email: string | null; plan: string | null }
	| { state: "signed-out" }
	/** Logged in some other way (Console or API key, Bedrock, Vertex): turns would not use the plan. */
	| { state: "not-subscription"; authMethod: string }
	| { state: "missing" }
	| { state: "error"; message: string };

/** token: T3 Code's setup token; profile: its own Claude Code config dir; default: the plain signed-in `claude`.
 *  `notInT3`: the stand-in for the plain `claude` when T3 Code lists no Claude account at all, so his
 *  accounts are missing from T3 Code (round 13, 4 minor 6). */
export interface ClaudeAccount { providerId: string; label: string; email: string | null; auth: "token" | "profile" | "default"; notInT3?: true }

/** The weekly window as Claude Code last reported it. resetsAt is Unix seconds. */
export interface ClaudeUsage { percentLeft: number; resetsAt: number | null; limited: boolean; checkedAt: number }

/** modelMissing: the account's last call found CLAUDE_MODEL unavailable on its plan or Claude Code version. */
export interface ClaudeAccountStatus { account: ClaudeAccount; connection: ClaudeConnection; usage: ClaudeUsage | null; modelMissing: boolean }

/** The one model every agent runs, at high effort, by the owner's ruling
 * (2026-11-14): there is no model or thinking choice anywhere. */
export const CLAUDE_MODEL = { id: "claude-opus-5-5", name: "Claude Opus 5.5", thinkingLevel: "high" } as const;

/** The effort of the lesson's own turns, the prober's, the teacher's and
 *  practice's, save the turn that writes the lesson's plan, which keeps
 *  CLAUDE_MODEL's, as every other agent does. One line to change: Edo
 *  decides from the round-10 effort test (16 Nov 2026). */
export const CHAT_EFFORT: "high" | "medium" = "high";

export const CLAUDE_USAGE_URL = "https://claude.ai/settings/usage";

/** An account whose sign-in can't be read (T3 Code holds no token for it):
 *  plain words, no account letter or file (round 7). */
export const CLAUDE_ACCOUNT_SIGNED_OUT = "Claude isn't signed in on this account.";

/** Every Claude failure's text ends by saying no API key was used, for
 *  Settings and the logs; the lesson's line leaves it out (round 15, m22). */
export const NO_KEY = " No API key was used.";

/** Any other failure is Claude Code's own error (a compaction that keeps
 *  refilling, an internal fault): his plan and sign-in are fine, so the
 *  line says only what failed (round 12, 4 minor 3: "check \`claude\` in
 *  a terminal and your plan" with 47% of the plan left). */
export const CLAUDE_FAILED = `Claude Code stopped with an error before it finished. Retry.${NO_KEY}`;

/** How a failed turn's text starts when Claude was signed out: the lesson
 *  reads every one as signed out, with Sign in and Retry beside it. */
export const CLAUDE_SIGNED_OUT_STARTS = [CLAUDE_ACCOUNT_SIGNED_OUT, "Claude Code is not signed in"] as const;

/** The lead of the curated plan-limit failure; the matcher below is the only way to detect it. */
export const CLAUDE_LIMIT_TEXT = "Your Claude plan's usage limit is reached.";

/** Did this failed turn stop at a Claude account's plan limit? */
export function isClaudeLimitFailure(failure: { provider?: string; errorMessage?: string } | undefined): boolean {
	return !!failure && isClaudeProvider(failure.provider) && failure.errorMessage?.startsWith(CLAUDE_LIMIT_TEXT) === true;
}

/** A window whose reset has passed is full again, until the next reading says otherwise. */
function effectiveUsage(usage: ClaudeUsage | null, now: number): ClaudeUsage | null {
	if (!usage || usage.resetsAt === null || usage.resetsAt * 1000 > now) return usage;
	// A limited reading's reset is the blocking window's (often the 5-hour one), so
	// only the block ends; the weekly share left is unknown until the next reading.
	if (usage.limited) return { ...usage, resetsAt: null, limited: false };
	return { ...usage, percentLeft: 100, resetsAt: null, limited: false };
}

/** The account to continue on after `current` hit its limit: connected, not
 * limited, most weekly usage left (ties: the sooner reset, since quota left
 * at a reset is lost). Accounts with no reading come after measured ones. */
export function nextClaudeAccount(current: string, statuses: readonly ClaudeAccountStatus[], now = Date.now()): ClaudeAccountStatus | null {
	const currentEmail = statuses.find((status) => status.account.providerId === current)?.account.email;
	const candidates = statuses
		.map((status) => ({ status, usage: effectiveUsage(status.usage, now) }))
		.filter(({ status, usage }) => status.account.providerId !== current && !(currentEmail && status.account.email === currentEmail) && status.connection.state === "connected" && !usage?.limited && (usage === null || usage.percentLeft > 0));
	candidates.sort((a, b) => {
		if (!a.usage || !b.usage) return a.usage ? -1 : b.usage ? 1 : 0;
		if (a.usage.percentLeft !== b.usage.percentLeft) return b.usage.percentLeft - a.usage.percentLeft;
		return (a.usage.resetsAt ?? Infinity) - (b.usage.resetsAt ?? Infinity);
	});
	return candidates[0]?.status ?? null;
}

/** The soonest weekly reset among connected accounts, for "all at their limit". */
export function soonestClaudeReset(statuses: readonly ClaudeAccountStatus[]): number | null {
	const resets = statuses.flatMap((status) => status.connection.state === "connected" && status.usage?.resetsAt ? [status.usage.resetsAt] : []);
	return resets.length ? Math.min(...resets) : null;
}
