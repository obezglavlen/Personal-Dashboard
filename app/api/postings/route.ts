import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/api/session";
import { route } from "@/lib/api/handler";
import { prisma } from "@/lib/db";
import { utcDay } from "@/lib/recurring-dates";

export const GET = route(async () => {
	const userId = await requireUserId();
	const date = utcDay(new Date());
	return NextResponse.json(
		await prisma.postedOccurrence.findMany({
			where: { userId, date },
			select: { entryId: true, scheduleId: true, date: true },
		}),
	);
});
