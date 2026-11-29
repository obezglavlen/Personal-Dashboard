import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { convertToBase } from "@/lib/format";
import { getRates } from "@/lib/rates";
import type { ExpenseInput } from "@/lib/validations/expense";
import type { IncomeInput } from "@/lib/validations/income";
import { buildExpenseData, buildIncomeData } from "./build-data";
import { ApiError } from "./errors";

/**
 * Keeps Expense/Income rows in sync with FinancialAccount balances.
 *
 * `accountAmount` stores the amount actually applied in the account's currency
 * (rounded to cents) so a later edit/delete can reverse the exact delta even
 * after FX rates move. A null `accountAmount` means the row never touched a
 * balance (legacy rows, or an income with no amount yet).
 */
type Tx = Prisma.TransactionClient;
// biome-ignore lint/suspicious/noExplicitAny: shared across two heterogeneous Prisma delegates
type Row = any;
type LedgerKind = "expense" | "income";
type AccountRef = { id: string; currency: string };

export const roundLedgerAmount = (n: number) => Math.round(n * 100) / 100;

/** Convert a record amount into the account's currency at today's rate. */
export function ledgerAmount(
	amount: number,
	from: string,
	to: string,
	rates: Record<string, number>,
): number {
	if (from === to) return amount;
	if (!rates[from]) {
		throw new ApiError(400, `No exchange rate available for ${from} to ${to}`);
	}
	return roundLedgerAmount(convertToBase(amount, from, to, rates));
}

async function findAccount(
	userId: string,
	accountId: string,
): Promise<AccountRef> {
	const account = await prisma.financialAccount.findFirst({
		where: { id: accountId, userId },
		select: { id: true, currency: true },
	});
	if (!account) throw new ApiError(404, "Account not found");
	return account;
}

async function findDefaultAccount(userId: string): Promise<AccountRef | null> {
	return prisma.financialAccount.findFirst({
		where: { userId, isDefault: true },
		orderBy: { updatedAt: "desc" },
		select: { id: true, currency: true },
	});
}

/** Amount to apply in the account's currency, or null when there is nothing to apply. */
async function accountCharge(
	account: AccountRef | null,
	amount: number | null | undefined,
	currency: string,
): Promise<number | null> {
	if (!account || amount == null) return null;
	const rates =
		account.currency === currency ? {} : await getRates(account.currency);
	return ledgerAmount(amount, currency, account.currency, rates);
}

async function adjustBalance(tx: Tx, accountId: string, delta: number) {
	if (!delta) return;
	await tx.financialAccount.update({
		where: { id: accountId },
		data: { balance: { increment: delta } },
	});
}

/** Pick the account for a new row: explicit id, else the user's default. */
async function accountForCreate(
	userId: string,
	accountId: string | null | undefined,
): Promise<AccountRef | null> {
	if (accountId) return findAccount(userId, accountId);
	return findDefaultAccount(userId);
}

export async function createLedgerEntry(
	kind: LedgerKind,
	userId: string,
	input: ExpenseInput | IncomeInput,
): Promise<Row> {
	const currency = input.currency ?? "USD";
	const amount = input.amount ?? null;
	const account = await accountForCreate(userId, input.accountId);
	const applied = await accountCharge(account, amount, currency);
	const data: Row = {
		...(kind === "expense"
			? buildExpenseData(input as ExpenseInput, userId)
			: buildIncomeData(input as IncomeInput, userId)),
		accountId: account?.id ?? null,
		accountAmount: applied,
	};

	return prisma.$transaction(async (tx) => {
		const row =
			kind === "expense"
				? await tx.expense.create({ data })
				: await tx.income.create({ data, include: { taxConfig: true } });
		if (account && applied != null) {
			await adjustBalance(
				tx,
				account.id,
				kind === "expense" ? -applied : applied,
			);
		}
		return row;
	});
}

export async function updateLedgerEntry(
	kind: LedgerKind,
	userId: string,
	id: string,
	input: Partial<ExpenseInput> | Partial<IncomeInput>,
): Promise<Row> {
	const delegate: Row = kind === "expense" ? prisma.expense : prisma.income;
	const old = await delegate.findFirst({
		where: { id, userId },
		select: {
			accountId: true,
			accountAmount: true,
			amount: true,
			currency: true,
		},
	});
	if (!old)
		throw new ApiError(
			404,
			kind === "expense" ? "Expense not found" : "Income not found",
		);

	const nextAmount = input.amount === undefined ? old.amount : input.amount;
	const nextCurrency = input.currency ?? old.currency;
	const nextAccountId =
		input.accountId === undefined ? old.accountId : input.accountId;
	const oldAmount = old.amount == null ? null : Number(old.amount);
	const amount = nextAmount == null ? null : Number(nextAmount);
	const accountChanged = nextAccountId !== old.accountId;
	const amountChanged = amount !== oldAmount || nextCurrency !== old.currency;

	let account: AccountRef | null = null;
	let applied: number | null = null;
	if (accountChanged || amountChanged) {
		account = nextAccountId ? await findAccount(userId, nextAccountId) : null;
		applied = await accountCharge(account, amount, nextCurrency);
	}

	const { accountId: _ignored, ...rest } = input;
	const data: Row = { ...rest };
	if (input.date !== undefined) {
		data.date = input.date ? new Date(input.date) : new Date();
	}
	if (accountChanged || amountChanged) {
		data.accountId = nextAccountId ?? null;
		data.accountAmount = applied;
	}

	const oldApplied =
		old.accountAmount == null ? null : Number(old.accountAmount);
	const balanceChanged = accountChanged || amountChanged;
	const refund = balanceChanged && old.accountId && oldApplied != null;

	return prisma.$transaction(async (tx) => {
		const row =
			kind === "expense"
				? await tx.expense.update({ where: { id, userId }, data })
				: await tx.income.update({
						where: { id, userId },
						data,
						include: { taxConfig: true },
					});

		if (refund) {
			await adjustBalance(
				tx,
				old.accountId,
				kind === "expense" ? oldApplied : -oldApplied,
			);
		}
		if (account && applied != null) {
			await adjustBalance(
				tx,
				account.id,
				kind === "expense" ? -applied : applied,
			);
		}
		return row;
	});
}

export async function deleteLedgerEntry(
	kind: LedgerKind,
	userId: string,
	id: string,
): Promise<void> {
	const delegate: Row = kind === "expense" ? prisma.expense : prisma.income;
	const old = await delegate.findFirst({
		where: { id, userId },
		select: { accountId: true, accountAmount: true },
	});
	if (!old)
		throw new ApiError(
			404,
			kind === "expense" ? "Expense not found" : "Income not found",
		);

	const applied = old.accountAmount == null ? null : Number(old.accountAmount);

	await prisma.$transaction(async (tx) => {
		if (kind === "expense") await tx.expense.delete({ where: { id, userId } });
		else await tx.income.delete({ where: { id, userId } });

		if (old.accountId && applied != null) {
			await adjustBalance(
				tx,
				old.accountId,
				kind === "expense" ? applied : -applied,
			);
		}
	});
}

/**
 * Resolve the account a due auto-post should hit. Stored ids are re-checked for
 * ownership; a missing id falls back to the user's default. Returns the amount
 * in the account's currency, or null when the user has no account.
 */
export async function resolvePostingCharge(
	userId: string,
	accountId: string | null | undefined,
	amount: number,
	currency: string,
): Promise<{ accountId: string; accountAmount: number } | null> {
	const account = await accountForCreate(userId, accountId);
	if (!account) return null;
	const applied = await accountCharge(account, amount, currency);
	if (applied == null) return null;
	return { accountId: account.id, accountAmount: applied };
}
