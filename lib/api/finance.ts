import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { buildAccountData } from "./build-data";
import type { AccountInput } from "@/lib/validations/account";
import { ApiError } from "./errors";

export type Tx = Prisma.TransactionClient;

// Take the same lock before reading balances, schedules, or prior ledger amounts.
// This also serializes changes to the default account and imports for this user.
export async function financeTransaction<T>(userId: string, work: (tx: Tx) => Promise<T>) {
	return prisma.$transaction(
		async (tx) => {
			await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
			return work(tx);
		},
		{ timeout: 20000, maxWait: 10000 },
	);
}

export async function moveBalance(
	tx: Tx,
	userId: string,
	accountId: string,
	delta: number,
	source: {
		kind: string;
		sourceId?: string;
		label: string;
		date: Date;
		amount: number;
		currency: string;
	},
) {
	const rounded = Math.round(delta * 100) / 100;
	if (!Number.isFinite(rounded)) throw new ApiError(400, "Invalid account amount.");
	if (!rounded) return;
	await tx.financialAccount.update({
		where: { id: accountId, userId },
		data: { balance: { increment: rounded } },
	});
	await tx.accountMovement.create({ data: { userId, accountId, delta: rounded, ...source } });
}

export async function ownedAccount(tx: Tx, userId: string, id: string) {
	const account = await tx.financialAccount.findFirst({ where: { id, userId } });
	if (!account) throw new ApiError(404, "Account not found");
	return account;
}

export async function createAccount(userId: string, input: AccountInput) {
	return financeTransaction(userId, async (tx) => {
		if (input.isDefault)
			await tx.financialAccount.updateMany({
				where: { userId, isDefault: true },
				data: { isDefault: false },
			});
		const row = await tx.financialAccount.create({ data: buildAccountData(input, userId) });
		await tx.accountMovement.create({
			data: {
				userId,
				accountId: row.id,
				kind: "opening",
				label: "Opening balance",
				date: row.createdAt,
				currency: row.currency,
				amount: row.balance,
				delta: row.balance,
			},
		});
		return row;
	});
}

export async function validateAllocation(
	tx: Tx,
	userId: string,
	accountId: string,
	currency: string,
	amount: number,
	goalId?: string,
) {
	const account = await ownedAccount(tx, userId, accountId);
	if (account.currency !== currency)
		throw new ApiError(400, "Goal and account currencies must match.");
	const other = await tx.goal.aggregate({
		where: { userId, accountId, ...(goalId ? { id: { not: goalId } } : {}) },
		_sum: { current: true },
	});
	if (
		Math.round((Number(other._sum.current ?? 0) + amount) * 100) >
		Math.round(Number(account.balance) * 100)
	) {
		throw new ApiError(409, "There is not enough unallocated money in this account.");
	}
}
