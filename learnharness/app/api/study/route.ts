import { project, projectionResponse, studyProjection } from "@/src/server";

export const dynamic = "force-dynamic";

/** The study home: every listed course's map with its run-up and last
 *  activity, or `available: false` when the engine cannot run. The
 *  server's kept read (server/projections.ts): after a write, the one read
 *  before it until the fresh one lands and is pushed. */
export async function GET() {
	return projectionResponse(await project(studyProjection));
}
