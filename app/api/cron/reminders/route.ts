import { NextResponse } from "next/server";
import { route } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { sendTimedReminders } from "@/lib/notifications/reminders";

export const POST = route(async (req) => {
	const secret = process.env.CRON_SECRET;
	if (!secret) throw new ApiError(503, "CRON_SECRET not configured");
	if (req.headers.get("authorization") !== `Bearer ${secret}`)
		throw new ApiError(401, "Unauthorized");
	const result = await sendTimedReminders();
	return NextResponse.json(result, { status: result.failed ? 207 : 200 });
});
export const GET = POST;
