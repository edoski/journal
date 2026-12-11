import { project, projectionResponse, topicProjection } from "@/src/server";

export const dynamic = "force-dynamic";

/** The topic page's read: `?workspace=` names a registered course,
 *  `?topic=` one of its topics, and `task` and `session` repeat for the
 *  open tasks that hold it and its sessions, and `begun=1` asks for a
 *  lesson he began's first review day. Answers `{ok: true, record,
 *  plans, firstReview?}` (the engine's attempts and task days, each session's plan),
 *  400 `bad_request` or 404 `unknown_course`. */
export async function GET(req: Request) {
	const read = await project(topicProjection(new URL(req.url).searchParams));
	return projectionResponse(read.body, { status: read.status }, read);
}
