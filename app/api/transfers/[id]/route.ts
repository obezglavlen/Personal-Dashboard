import { NextResponse } from "next/server";
import { route } from "@/lib/api/handler";
import { requireUserId } from "@/lib/api/session";
import { reverseTransfer } from "@/lib/api/transfers";

export const DELETE = route(async (_req, ctx: { params: Promise<{ id: string }> }) => {
	const userId = await requireUserId();
	return NextResponse.json(await reverseTransfer(userId, (await ctx.params).id));
});
