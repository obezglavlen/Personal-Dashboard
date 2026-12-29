import { NextResponse } from "next/server";
import { route } from "@/lib/api/handler";
import { requireUserId } from "@/lib/api/session";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/api/errors";

export const GET = route(async (_req, ctx: { params: Promise<{ id: string }> }) => {
	const userId = await requireUserId();
	const { id: accountId } = await ctx.params;
	const where = { userId, accountId };
	const account = await prisma.financialAccount.findFirst({ where: { userId, id: accountId } });
	if (!account) throw new ApiError(404, "Account not found");
	const [movements, expenses, incomes, subscriptions, recurring] = await Promise.all([
		prisma.accountMovement.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
		prisma.expense.findMany({ where, orderBy: { date: "desc" } }),
		prisma.income.findMany({ where, orderBy: { date: "desc" } }),
		prisma.subscription.findMany({ where, select: { id: true, name: true } }),
		prisma.recurringTransaction.findMany({ where, select: { id: true, name: true } }),
	]);
	const linked = new Set(movements.map((m) => m.sourceId));
	const history = [...expenses, ...incomes].filter((row) => !linked.has(row.id));
	return NextResponse.json({ movements, history, subscriptions, recurring });
});
