import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const expense = {
		create: vi.fn(),
		findFirst: vi.fn(),
		update: vi.fn(),
		delete: vi.fn(),
	};
	const income = {
		create: vi.fn(),
		findFirst: vi.fn(),
		update: vi.fn(),
		delete: vi.fn(),
	};
	const financialAccount = {
		findFirst: vi.fn(),
		update: vi.fn(),
	};
	const prisma = {
		taxRecord: { findFirst: vi.fn() },
		expense,
		income,
		financialAccount,
		$transaction: vi.fn(),
		$queryRaw: vi.fn(),
		accountMovement: { create: vi.fn() },
	};
	return { prisma, expense, income, financialAccount, getRates: vi.fn() };
});

vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/rates", () => ({ getRates: mocks.getRates }));

import { createLedgerEntry, deleteLedgerEntry, ledgerAmount, updateLedgerEntry } from "./ledger";

const account = { id: "acc-1", currency: "USD" };

beforeEach(() => {
	vi.clearAllMocks();
	mocks.prisma.$transaction.mockImplementation(async (fn: (tx: typeof mocks.prisma) => unknown) =>
		fn(mocks.prisma),
	);
	mocks.expense.create.mockResolvedValue({ id: "exp-1" });
	mocks.expense.update.mockResolvedValue({ id: "exp-1" });
	mocks.income.create.mockResolvedValue({ id: "inc-1" });
	mocks.income.update.mockResolvedValue({ id: "inc-1" });
	mocks.financialAccount.findFirst.mockResolvedValue(account);
	mocks.financialAccount.update.mockResolvedValue({});
	mocks.getRates.mockResolvedValue({});
});

describe("ledgerAmount", () => {
	it("returns the amount unchanged for the same currency", () => {
		expect(ledgerAmount(12.5, "USD", "USD", {})).toBe(12.5);
	});

	it("converts into the account currency and rounds to cents", () => {
		// rates[X] = units of X per 1 base, so USD->EUR is amount / rates.USD.
		expect(ledgerAmount(100, "USD", "EUR", { USD: 1.1 })).toBe(90.91);
	});

	it("throws instead of silently keeping the amount when no rate exists", () => {
		expect(() => ledgerAmount(100, "USD", "EUR", {})).toThrow("No exchange rate available");
	});
});

describe("createLedgerEntry", () => {
	it("uses the default account and debits the converted amount for an expense", async () => {
		mocks.financialAccount.findFirst.mockResolvedValue({
			id: "acc-eur",
			currency: "EUR",
		});
		mocks.getRates.mockResolvedValue({ USD: 1.1 });

		await createLedgerEntry("expense", "user-1", {
			name: "Lunch",
			amount: 110,
			currency: "USD",
		});

		expect(mocks.financialAccount.findFirst).toHaveBeenCalledWith({
			where: { userId: "user-1", isDefault: true },
			orderBy: { updatedAt: "desc" },
			select: { id: true, currency: true },
		});
		expect(mocks.expense.create).toHaveBeenCalledWith({
			data: expect.objectContaining({
				userId: "user-1",
				accountId: "acc-eur",
				accountAmount: 100,
			}),
		});
		expect(mocks.financialAccount.update).toHaveBeenCalledWith({
			where: { id: "acc-eur", userId: "user-1" },
			data: { balance: { increment: -100 } },
		});
	});

	it("credits the default account for income", async () => {
		await createLedgerEntry("income", "user-1", {
			amount: 500,
			currency: "USD",
		});

		expect(mocks.income.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					accountId: "acc-1",
					accountAmount: 500,
				}),
				include: { taxConfig: true },
			}),
		);
		expect(mocks.financialAccount.update).toHaveBeenCalledWith({
			where: { id: "acc-1", userId: "user-1" },
			data: { balance: { increment: 500 } },
		});
	});

	it("rejects another user's account", async () => {
		mocks.financialAccount.findFirst.mockResolvedValue(null);

		await expect(
			createLedgerEntry("expense", "user-1", {
				name: "Lunch",
				amount: 10,
				currency: "USD",
				accountId: "foreign",
			}),
		).rejects.toThrow("Account not found");
		expect(mocks.expense.create).not.toHaveBeenCalled();
	});
});

describe("updateLedgerEntry", () => {
	it("applies only the difference when the amount changes", async () => {
		mocks.expense.findFirst.mockResolvedValue({
			accountId: "acc-1",
			accountAmount: 100,
			amount: 100,
			currency: "USD",
		});

		await updateLedgerEntry("expense", "user-1", "exp-1", { amount: 40 });

		expect(mocks.expense.update).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { id: "exp-1", userId: "user-1" },
				data: expect.objectContaining({ accountAmount: 40 }),
			}),
		);
		expect(mocks.financialAccount.update).toHaveBeenCalledTimes(1);
		expect(mocks.financialAccount.update).toHaveBeenCalledWith({
			where: { id: "acc-1", userId: "user-1" },
			data: { balance: { increment: 60 } },
		});
	});

	it("does not touch balances when only descriptive fields change", async () => {
		mocks.expense.findFirst.mockResolvedValue({
			accountId: "acc-1",
			accountAmount: 100,
			amount: 100,
			currency: "USD",
		});

		await updateLedgerEntry("expense", "user-1", "exp-1", {
			description: "Edited",
		});

		expect(mocks.expense.update).toHaveBeenCalledWith(
			expect.objectContaining({ data: { description: "Edited" } }),
		);
		expect(mocks.financialAccount.update).not.toHaveBeenCalled();
	});

	it("refunds and unlinks when the account is cleared", async () => {
		mocks.expense.findFirst.mockResolvedValue({
			accountId: "acc-1",
			accountAmount: 100,
			amount: 100,
			currency: "USD",
		});

		await updateLedgerEntry("expense", "user-1", "exp-1", {
			accountId: null,
		});

		expect(mocks.expense.update).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					accountId: null,
					accountAmount: null,
				}),
			}),
		);
		expect(mocks.financialAccount.update).toHaveBeenCalledWith({
			where: { id: "acc-1", userId: "user-1" },
			data: { balance: { increment: 100 } },
		});
	});
});

describe("deleteLedgerEntry", () => {
	it("refunds the stored account amount and deletes the row", async () => {
		mocks.expense.findFirst.mockResolvedValue({
			accountId: "acc-1",
			accountAmount: 42.5,
		});

		await deleteLedgerEntry("expense", "user-1", "exp-1");

		expect(mocks.expense.delete).toHaveBeenCalledWith({
			where: { id: "exp-1", userId: "user-1" },
		});
		expect(mocks.financialAccount.update).toHaveBeenCalledWith({
			where: { id: "acc-1", userId: "user-1" },
			data: { balance: { increment: 42.5 } },
		});
	});
});

it("allows skipping the default account when creating a record", async () => {
	await createLedgerEntry("expense", "user-1", { name: "Cash", amount: 5, skipAccount: true });
	expect(mocks.financialAccount.findFirst).not.toHaveBeenCalled();
	expect(mocks.expense.create).toHaveBeenCalledWith({
		data: expect.objectContaining({ accountId: null, accountAmount: null }),
	});
	expect(mocks.financialAccount.update).not.toHaveBeenCalled();
});
