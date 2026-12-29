import type { Prisma } from "@/generated/prisma/client";
import { financeTransaction, moveBalance } from "./finance";
import { convertToBase } from "@/lib/format";
import { getRates } from "@/lib/rates";
import type { ExpenseInput } from "@/lib/validations/expense";
import type { IncomeInput } from "@/lib/validations/income";
import { buildExpenseData, buildIncomeData } from "./build-data";
import { syncTags } from "./tags";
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
	if (from === to || amount === 0) return amount;
	if (!Number.isFinite(rates[from]) || rates[from] <= 0) {
		throw new ApiError(400, `No exchange rate available for ${from} to ${to}`);
	}
	const converted = roundLedgerAmount(convertToBase(amount, from, to, rates));
	if (!Number.isFinite(converted) || converted >= 1e12)
		throw new ApiError(400, "Converted amount exceeds the account limit.");
	return converted;
}

async function findAccount(tx: Tx, userId: string, accountId: string): Promise<AccountRef> {
	const account = await tx.financialAccount.findFirst({
		where: { id: accountId, userId },
		select: { id: true, currency: true },
	});
	if (!account) throw new ApiError(404, "Account not found");
	return account;
}

async function findDefaultAccount(tx: Tx, userId: string): Promise<AccountRef | null> {
	return tx.financialAccount.findFirst({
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
	const rates = account.currency === currency ? {} : await getRates(account.currency);
	return ledgerAmount(amount, currency, account.currency, rates);
}

/** Pick the account for a new row: explicit id, else the user's default. */
async function accountForCreate(
	tx: Tx,
	userId: string,
	accountId: string | null | undefined,
): Promise<AccountRef | null> {
	if (accountId) return findAccount(tx, userId, accountId);
	return findDefaultAccount(tx, userId);
}

export async function createLedgerEntry(
	kind: LedgerKind,
	userId: string,
	input: ExpenseInput | IncomeInput,
): Promise<Row> {
	return financeTransaction(userId, (tx) => insertLedgerEntry(tx, kind, userId, input));
}

export async function insertLedgerEntry(
	tx: Tx,
	kind: LedgerKind,
	userId: string,
	input: ExpenseInput | IncomeInput,
): Promise<Row> {
	const currency = input.currency ?? "USD";
	if ("tags" in input) await syncTags(userId, input.tags, tx);
	const amount = input.amount ?? null;
	const account = input.skipAccount ? null : await accountForCreate(tx, userId, input.accountId);
	const applied = await accountCharge(account, amount, currency);
	const data: Row = {
		...(kind === "expense"
			? buildExpenseData(input as ExpenseInput, userId)
			: buildIncomeData(input as IncomeInput, userId)),
		accountId: account?.id ?? null,
		accountAmount: applied,
	};

	const row =
		kind === "expense"
			? await tx.expense.create({ data })
			: await tx.income.create({ data, include: { taxConfig: true } });
	if (account && applied != null) {
		await moveBalance(tx, userId, account.id, kind === "expense" ? -applied : applied, {
			kind,
			sourceId: row.id,
			label: "name" in row ? row.name : (row.description ?? "Income"),
			date: row.date,
			amount: Number(row.amount),
			currency,
		});
	}
	return row;
}

export async function updateLedgerEntry(
	kind: LedgerKind,
	userId: string,
	id: string,
	input: Partial<ExpenseInput> | Partial<IncomeInput>,
): Promise<Row> {
	return financeTransaction(userId, async (tx) => {
		const delegate: Row = kind === "expense" ? tx.expense : tx.income;
		const old = await delegate.findFirst({
			where: { id, userId },
			select: {
				accountId: true,
				accountAmount: true,
				amount: true,
				currency: true,
				date: true,
			},
		});
		if (!old)
			throw new ApiError(404, kind === "expense" ? "Expense not found" : "Income not found");

		const nextAmount = input.amount === undefined ? old.amount : input.amount;
		const nextCurrency = input.currency ?? old.currency;
		const nextAccountId = input.skipAccount
			? null
			: input.accountId === undefined
				? old.accountId
				: input.accountId;
		const oldAmount = old.amount == null ? null : Number(old.amount);
		const amount = nextAmount == null ? null : Number(nextAmount);
		const accountChanged = nextAccountId !== old.accountId;
		const amountChanged = amount !== oldAmount || nextCurrency !== old.currency;

		let account: AccountRef | null = null;
		let applied: number | null = null;
		if (accountChanged || amountChanged) {
			account = nextAccountId ? await findAccount(tx, userId, nextAccountId) : null;
			applied = await accountCharge(account, amount, nextCurrency);
		}

		if ("tags" in input) await syncTags(userId, input.tags, tx);
		const { accountId: _ignored, skipAccount: _, ...rest } = input;
		const data: Row = { ...rest };
		if (input.date !== undefined) {
			data.date = input.date ? new Date(input.date) : new Date();
		}
		if (accountChanged || amountChanged) {
			data.accountId = nextAccountId ?? null;
			data.accountAmount = applied;
		}

		const oldApplied = old.accountAmount == null ? null : Number(old.accountAmount);
		const dateChanged =
			input.date !== undefined && new Date(input.date).getTime() !== old.date?.getTime();
		if (kind === "expense" && (amountChanged || accountChanged || dateChanged)) {
			const linked = await tx.taxRecord.findFirst({ where: { userId, paymentId: id } });
			if (linked)
				throw new ApiError(
					409,
					"Unlink this tax payment before changing its amount, account or date.",
				);
		}
		const balanceChanged = accountChanged || amountChanged;
		const refund = balanceChanged && old.accountId && oldApplied != null;

		const row =
			kind === "expense"
				? await tx.expense.update({ where: { id, userId }, data })
				: await tx.income.update({
						where: { id, userId },
						data,
						include: { taxConfig: true },
					});

		const sign = kind === "expense" ? -1 : 1;
		const source = {
			kind: "correction",
			sourceId: id,
			label: "name" in row ? row.name : (row.description ?? "Income"),
			date: new Date(),
			amount: amount ?? 0,
			currency: nextCurrency,
		};
		if (refund && old.accountId !== account?.id) {
			await moveBalance(tx, userId, old.accountId, -sign * oldApplied, {
				...source,
				amount: oldAmount ?? 0,
				currency: old.currency,
			});
		}
		if (account && applied != null) {
			const prior = accountChanged ? 0 : (oldApplied ?? 0);
			await moveBalance(tx, userId, account.id, sign * (applied - prior), source);
		} else if (refund && old.accountId === account?.id) {
			await moveBalance(tx, userId, old.accountId, -sign * oldApplied, source);
		}
		return row;
	});
}

export async function deleteLedgerEntry(
	kind: LedgerKind,
	userId: string,
	id: string,
): Promise<void> {
	return financeTransaction(userId, async (tx) => {
		const delegate: Row = kind === "expense" ? tx.expense : tx.income;
		const old = await delegate.findFirst({
			where: { id, userId },
			select: { accountId: true, accountAmount: true, currency: true, amount: true },
		});
		if (!old)
			throw new ApiError(404, kind === "expense" ? "Expense not found" : "Income not found");

		const applied = old.accountAmount == null ? null : Number(old.accountAmount);

		if (
			kind === "expense" &&
			(await tx.taxRecord.findFirst({ where: { userId, paymentId: id } }))
		) {
			throw new ApiError(409, "Unlink this tax payment before deleting the expense.");
		}
		if (kind === "expense") await tx.expense.delete({ where: { id, userId } });
		else await tx.income.delete({ where: { id, userId } });

		if (old.accountId && applied != null) {
			await moveBalance(tx, userId, old.accountId, kind === "expense" ? applied : -applied, {
				kind: "reversal",
				sourceId: id,
				label: "Deleted " + kind,
				date: new Date(),
				amount: Number(old.amount),
				currency: old.currency,
			});
		}
	});
}

/**
 * Resolve the account a due auto-post should hit. Stored ids are re-checked for
 * ownership; a missing id falls back to the user's default. Returns the amount
 * in the account's currency, or null when the user has no account.
 */
export async function resolvePostingCharge(
	tx: Tx,
	userId: string,
	accountId: string | null | undefined,
	amount: number,
	currency: string,
): Promise<{ accountId: string; accountAmount: number } | null> {
	const account = await accountForCreate(tx, userId, accountId);
	if (!account) return null;
	const applied = await accountCharge(account, amount, currency);
	if (applied == null) return null;
	return { accountId: account.id, accountAmount: applied };
}
