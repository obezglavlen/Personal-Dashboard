import { NextResponse } from "next/server";
import { ApiError } from "@/lib/api/errors";
import { route } from "@/lib/api/handler";
import { requireUserId } from "@/lib/api/session";
import { listOccurrences } from "@/lib/calendar/service";

const DAY_MS = 86_400_000;

/**
 * Expanded calendar occurrences within a range. `from`/`to` are ISO instants;
 * defaults cover now through +90 days (enough for the dashboard widget). The
 * calendar page passes the visible month's bounds.
 */
async function handler(req: Request): Promise<NextResponse> {
	const userId = await requireUserId();
	const url = new URL(req.url);
	const now = new Date();
	const from = url.searchParams.get("from") ?? now.toISOString();
	const to = url.searchParams.get("to") ?? new Date(now.getTime() + 90 * DAY_MS).toISOString();
	const span = Date.parse(to) - Date.parse(from);
	if (!Number.isFinite(span) || span < 0 || span > 366 * DAY_MS)
		throw new ApiError(400, "Choose a valid range of up to 366 days.");
	const occurrences = await listOccurrences(userId, from, to);
	return NextResponse.json(occurrences);
}

export const GET = route(handler);
