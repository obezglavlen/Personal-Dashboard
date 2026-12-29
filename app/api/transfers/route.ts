import { NextResponse } from "next/server";
import { route } from "@/lib/api/handler";
import { parseBody } from "@/lib/api/json";
import { requireUserId } from "@/lib/api/session";
import { createTransfer, transferSchema } from "@/lib/api/transfers";
import { prisma } from "@/lib/db";

export const GET = route(async () => {
	const userId = await requireUserId();
	return NextResponse.json(
		await prisma.transfer.findMany({ where: { userId }, orderBy: { date: "desc" } }),
	);
});
export const POST = route(async (req) => {
	const userId = await requireUserId();
	return NextResponse.json(await createTransfer(userId, await parseBody(req, transferSchema)), {
		status: 201,
	});
});
