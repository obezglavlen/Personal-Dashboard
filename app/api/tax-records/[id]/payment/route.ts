import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/api/handler";
import { financeTransaction, ownedAccount } from "@/lib/api/finance";
import { requireUserId } from "@/lib/api/session";
import { ApiError } from "@/lib/api/errors";
import { parseBody } from "@/lib/api/json";
import { insertLedgerEntry } from "@/lib/api/ledger";
import { syncTags } from "@/lib/api/tags";
import { calendarDate, entryAmount } from "@/lib/validations/money";

const action = z.discriminatedUnion("type", [
	z.object({ type: z.literal("estimate") }),
	z.object({ type: z.literal("link"), expenseId: z.string().min(1) }),
	z.object({
		type: z.literal("pay"),
		accountId: z.string().min(1),
		date: calendarDate,
		amount: entryAmount.pipe(z.number().positive()),
	}),
]);

export const POST = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
	const userId = await requireUserId();
	const { id } = await ctx.params;
	const input = await parseBody(req, action);
	const result = await financeTransaction(userId, async (tx) => {
		const where = { id, userId };
		const tax = await tx.taxRecord.findFirst({ where, include: { taxConfig: true } });
		if (!tax) throw new ApiError(404, "Tax record not found");
		if (input.type === "estimate") {
			return tx.taxRecord.update({ where, data: { status: "estimated", paymentId: null } });
		}
		if (tax.paymentId) throw new ApiError(409, "This tax already has a payment.");
		if (input.type === "pay") {
			await ownedAccount(tx, userId, input.accountId);
			if (input.date.slice(0, 10) > new Date().toISOString().slice(0, 10))
				throw new ApiError(400, "Payment date must be today or earlier.");
		}
		const expense =
			input.type === "link"
				? await tx.expense.findFirst({
						where: { userId, id: input.expenseId, taxPayment: null, date: { lte: new Date() } },
					})
				: await insertLedgerEntry(tx, "expense", userId, {
						name: tax.taxConfig?.name ?? "Tax payment",
						amount: input.amount,
						currency: tax.currency,
						date: input.date,
						accountId: input.accountId,
						tags: ["taxes"],
					});
		if (!expense) throw new ApiError(409, "Choose an existing, unlinked payment.");
		if (!expense.tags.includes("taxes"))
			await tx.expense.update({
				where: { userId, id: expense.id },
				data: { tags: { push: "taxes" } },
			});
		await syncTags(userId, ["taxes"], tx);
		return tx.taxRecord.update({ where, data: { status: "paid", paymentId: expense.id } });
	});
	return NextResponse.json(result);
});
