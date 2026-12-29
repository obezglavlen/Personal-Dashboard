import { z } from "zod";
import { calendarDate, money } from "@/lib/validations/money";
import { financeTransaction, moveBalance, ownedAccount, type Tx } from "./finance";
import { ApiError } from "./errors";

export const transferSchema = z.object({
	fromId: z.string().min(1),
	toId: z.string().min(1),
	sent: money.pipe(z.number().positive()),
	received: money.pipe(z.number().positive()),
	date: calendarDate,
	goalId: z.string().min(1).optional(),
});

async function apply(
	tx: Tx,
	userId: string,
	transfer: {
		id: string;
		fromId: string;
		toId: string;
		sent: unknown;
		received: unknown;
		date: Date;
		goalId: string | null;
	},
	reverse: boolean,
) {
	const from = await ownedAccount(tx, userId, transfer.fromId);
	const to = await ownedAccount(tx, userId, transfer.toId);
	const sent = Number(transfer.sent);
	const received = Number(transfer.received);
	const sign = reverse ? -1 : 1;
	const debit = reverse ? to : from;
	const allocation = await tx.goal.aggregate({
		where: { userId, accountId: debit.id },
		_sum: { current: true },
	});
	const reserved =
		Number(allocation._sum.current ?? 0) - (reverse && transfer.goalId ? received : 0);
	if (
		reserved > 0 &&
		Math.round((Number(debit.balance) - (reverse ? received : sent)) * 100) <
			Math.round(reserved * 100)
	) {
		throw new ApiError(409, "This would use funds reserved for savings goals.");
	}
	const common = {
		sourceId: transfer.id,
		kind: reverse ? "reversal" : "transfer",
		date: reverse ? new Date() : transfer.date,
	};
	if (transfer.goalId) {
		const goal = await tx.goal.findFirst({
			where: { id: transfer.goalId, userId, accountId: to.id, currency: to.currency },
		});
		if (!goal || (reverse && Number(goal.current) < received))
			throw new ApiError(409, "Check the goal allocation before changing this transfer.");
		await tx.goal.update({
			where: { id: goal.id, userId },
			data: { current: { increment: sign * received } },
		});
	}
	await moveBalance(tx, userId, from.id, -sign * sent, {
		...common,
		label: "Transfer to " + to.name,
		amount: received,
		currency: to.currency,
	});
	await moveBalance(tx, userId, to.id, sign * received, {
		...common,
		label: "Transfer from " + from.name,
		amount: sent,
		currency: from.currency,
	});
}

export async function createTransfer(userId: string, input: z.infer<typeof transferSchema>) {
	if (input.fromId === input.toId) throw new ApiError(400, "Choose two different accounts.");
	if (input.date.slice(0, 10) > new Date().toISOString().slice(0, 10))
		throw new ApiError(400, "Choose today or an earlier date.");
	return financeTransaction(userId, async (tx) => {
		const from = await ownedAccount(tx, userId, input.fromId);
		const to = await ownedAccount(tx, userId, input.toId);
		if (from.currency === to.currency && input.sent !== input.received)
			throw new ApiError(400, "Amounts must match in the same currency.");
		const transfer = await tx.transfer.create({
			data: { ...input, userId, date: new Date(input.date) },
		});
		await apply(tx, userId, transfer, false);
		return transfer;
	});
}

export async function reverseTransfer(userId: string, id: string) {
	return financeTransaction(userId, async (tx) => {
		const transfer = await tx.transfer.findFirst({ where: { userId, id } });
		if (!transfer) throw new ApiError(404, "Transfer not found");
		if (transfer.reversedAt) return transfer;
		await apply(tx, userId, transfer, true);
		return tx.transfer.update({ where: { userId, id }, data: { reversedAt: new Date() } });
	});
}
