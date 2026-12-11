"use client";

import { useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import { notificationsOn } from "@/src/core";
import { CHATS_READ, SETTINGS_READ, STUDY_READ, readNow } from "@/components/store/use-data";
import { useServerEvent } from "@/components/server-events";
import { needsYouNow } from "@/components/study-home/needs-you";
import { withLessonHere } from "@/components/study-home/study-facts";
import { planNotice, workNotice, type Notice } from "@/components/desktop-notices";

/** The Mac app's notification bridge (electron/preload.cjs): absent in a browser. */
interface NoticeBridge {
	notify?: (notice: Notice) => void;
	onInUse?: (cb: () => void) => () => void;
	onOpen?: (cb: (href: string) => void) => () => void;
}

const bridge = (): NoticeBridge | undefined => (typeof window === "undefined" ? undefined : (window as Window & { lh?: NoticeBridge }).lh);

/** Whether he left the notifications on (Settings, General). */
async function noticesOn(): Promise<boolean> {
	const body = await readNow(SETTINGS_READ);
	return notificationsOn(body?.settings ?? null);
}

/** Today's plan from Home's own read (the window's) and Today's own lines, or null. */
async function todayPlan(): Promise<Notice | null> {
	const [study, listed] = await Promise.all([readNow(STUDY_READ), readNow(CHATS_READ)]);
	if (!study?.available || study.courses.length === 0 || !listed) return null;
	const chats = listed.chats;
	const courses = withLessonHere(study.courses, chats);
	const today = courses[0]!.map.today;
	const { lines } = needsYouNow(courses, chats, today);
	return planNotice(lines.map((line) => line.title), study.hours ?? [], today, new Date());
}

/**
 * The Mac app's side of its notifications (spec: desktop-notices.md):
 * when the app comes into use (this window opening, the Mac waking or
 * unlocking) it offers today's plan, and when work he started finishes it
 * offers that; the shell shows each at most once, the plan once a day, and
 * each only while no window of the app is focused. A click opens the
 * place a notification names here. Renders nothing; inert in a browser.
 */
export function DesktopNoticeBridge() {
	const router = useRouter();
	const offer = useCallback(async (make: () => Promise<Notice | null> | Notice | null) => {
		const notify = bridge()?.notify;
		if (!notify) return;
		try {
			if (!(await noticesOn())) return;
			const notice = await make();
			if (notice) notify(notice);
		} catch {
			/* a notification is never worth an error */
		}
	}, []);

	useEffect(() => {
		const lh = bridge();
		if (!lh?.notify) return;
		void offer(todayPlan);
		const offInUse = lh.onInUse?.(() => void offer(todayPlan));
		const offOpen = lh.onOpen?.((href) => router.push(href));
		return () => {
			offInUse?.();
			offOpen?.();
		};
	}, [offer, router]);

	useServerEvent("work-finished", (work) => void offer(() => workNotice(work)));
	return null;
}
