"use client";

import Link from "next/link";
import { CalendarDaysIcon, HouseIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, SearchIcon, SettingsIcon, SquarePenIcon, type LucideIcon } from "lucide-react";
import { kbdEventForAction, type KeyAction } from "@/src/core";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

/** One of the rail's buttons: its icon, its name as a tooltip on the right
 *  with its shortcut, the selected fill on its own page. */
function RailButton({
	icon: Icon,
	label,
	action,
	here = false,
	href,
	onClick,
	testId,
}: {
	icon: LucideIcon;
	label: string;
	action?: KeyAction;
	here?: boolean;
	href?: string;
	onClick?: () => void;
	testId?: string;
}) {
	const className = cn("lh-no-drag", here && "bg-fill-selected text-foreground");
	return (
		<Hint label={label} action={action} side="right">
			{href ? (
				<Button asChild variant="quiet" size="icon-bar" aria-label={label} aria-current={here ? "page" : undefined} data-testid={testId} className={className}>
					<Link href={href} onClick={blurAfterPointerClick}>
						<Icon />
					</Link>
				</Button>
			) : (
				<Button
					variant="quiet"
					size="icon-bar"
					aria-label={label}
					data-testid={testId}
					className={className}
					onClick={(e) => {
						onClick?.();
						blurAfterPointerClick(e);
					}}
				>
					<Icon />
				</Button>
			)}
		</Hint>
	);
}

/**
 * The sidebar's toggle where T3 Code's stands (spec: unit-inbox.md, "The
 * window's top-left"). In a browser it is the folded rail's open button,
 * centred in the rail's head; open, the sidebar's own Close sidebar in Home's
 * row takes its place. In the Mac app it is the one toggle, open or folded:
 * in the window's band beside the traffic lights, level with them
 * (`.lh-rail-toggle`), so it never moves when the sidebar opens or folds.
 * The app shell draws it after the page, so in the Mac app the drag band it
 * stands over cannot take its clicks (Electron resolves drag regions in page
 * order).
 */
export function SidebarToggle({ open, macApp, onToggle }: { open: boolean; macApp: boolean; onToggle: () => void }) {
	const shown = macApp || !open;
	// Mounted open or folded; in a browser it shows once the panel's edge has swept past it, and goes as the edge comes back (`rail-toggle-motion`).
	return (
		<div inert={!shown} className={cn("lh-rail-toggle", !macApp && "rail-toggle-motion", !shown && "invisible")}>
			<RailButton
				icon={open ? PanelLeftCloseIcon : PanelLeftOpenIcon}
				label={open ? "Close sidebar" : "Open sidebar"}
				action="toggle-sidebar"
				onClick={onToggle}
				testId={open ? "sidebar-close" : "sidebar-open"}
			/>
		</div>
	);
}

/**
 * The folded sidebar (spec: unit-inbox.md, "Folded"), shadcn's icon rail:
 * a 48px column whose head is the window's 52px band, which holds the open
 * toggle (`SidebarToggle`), then Home, Calendar, Search (which opens the
 * sidebar on its field) and New lesson, and Settings at the foot, each named
 * in a tooltip with its shortcut.
 */
export function SidebarRail({ pathname, onNewLesson, onSettings }: { pathname: string; onNewLesson: () => void; onSettings: () => void }) {
	return (
		<nav aria-label="Sidebar" data-slot="sidebar-rail" className="flex h-full w-full flex-col items-center border-r bg-background pb-2">
			<div className="lh-drag lh-rail-head relative flex w-full shrink-0 items-center justify-center">
				<span aria-hidden data-slot="sidebar-rail-rule" className="absolute bottom-0 left-1/2 h-px w-5 -translate-x-1/2 bg-border" />
			</div>
			<div className="lh-drag lh-rail-icons flex w-full flex-1 flex-col items-center gap-1 pt-0.5">
				<RailButton icon={HouseIcon} label="Home" href="/" here={pathname === "/"} />
				<RailButton icon={CalendarDaysIcon} label="Calendar" href="/calendar" here={pathname === "/calendar"} />
				<RailButton icon={SearchIcon} label="Search" action="sessions-search" onClick={() => window.dispatchEvent(new Event(kbdEventForAction("sessions-search")))} />
				<RailButton icon={SquarePenIcon} label="New lesson" action="new-session" onClick={onNewLesson} />
			</div>
			<RailButton icon={SettingsIcon} label="Settings" action="open-settings" onClick={onSettings} />
		</nav>
	);
}
