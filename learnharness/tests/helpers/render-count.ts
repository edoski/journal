/** Counts what React renders, the way React DevTools does: a DevTools hook
 *  that hears every commit and walks its fibers for the components that
 *  rendered in it (PerformedWork), as T3 Code's scripts/render-metrics.ts
 *  counts renders. Import it before anything loads react-dom: the renderer
 *  finds the hook when it loads. */

type Fiber = { tag: number; key: string | null; flags: number; child: Fiber | null; sibling: Fiber | null; memoizedProps: Record<string, unknown> | null };

/** Function, class, forwardRef, memo and simple memo components. */
const COMPONENT = new Set([0, 1, 11, 14, 15]);
const PERFORMED_WORK = 1;

export interface Renders {
	commits: number;
	/** Components that rendered inside the element carrying `attribute`. */
	inside: number;
	/** Of those, the ones inside a child keyed by one of `keys`. */
	inKeyed: number;
}

let seen = new Set<Fiber>();
let counting: { attribute: string; keys: ReadonlySet<string>; renders: Renders } | null = null;

function walk(root: Fiber): void {
	const now = new Set<Fiber>();
	const stack: Array<{ fiber: Fiber; inside: boolean; keyed: boolean }> = [{ fiber: root, inside: false, keyed: false }];
	while (stack.length) {
		const { fiber, inside, keyed } = stack.pop()!;
		const enters = inside || (counting !== null && fiber.tag === 5 && fiber.memoizedProps?.[counting.attribute] !== undefined);
		const inKey = keyed || (enters && fiber.key !== null && counting!.keys.has(fiber.key));
		if (COMPONENT.has(fiber.tag) && (fiber.flags & PERFORMED_WORK) === PERFORMED_WORK) {
			now.add(fiber);
			if (counting && !seen.has(fiber) && enters) {
				counting!.renders.inside++;
				if (inKey) counting!.renders.inKeyed++;
			}
		}
		if (fiber.sibling) stack.push({ fiber: fiber.sibling, inside, keyed });
		if (fiber.child) stack.push({ fiber: fiber.child, inside: enters, keyed: inKey });
	}
	seen = now;
}

const renderers = new Map<number, unknown>();
(globalThis as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
	supportsFiber: true,
	isDisabled: false,
	renderers,
	inject(renderer: unknown) {
		const id = renderers.size + 1;
		renderers.set(id, renderer);
		return id;
	},
	checkDCE() {},
	onScheduleFiberRoot() {},
	onCommitFiberUnmount() {},
	onPostCommitFiberRoot() {},
	onCommitFiberRoot(_id: number, root: { current: Fiber }) {
		// Walked on every commit, so a fiber a bailout left with its old flag
		// is never counted as rendering again.
		if (counting) counting.renders.commits++;
		walk(root.current);
	},
};

/** Starts counting the renders inside the element carrying `attribute`,
 *  and inside its children keyed by `keys`; returns the live tally. */
export function countRenders(attribute: string, keys: Iterable<string>): Renders {
	const renders = { commits: 0, inside: 0, inKeyed: 0 };
	counting = { attribute, keys: new Set(keys), renders };
	return renders;
}

export function stopCounting(): void {
	counting = null;
}
