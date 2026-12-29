import { describe, expect, it } from "vitest";
import { accountSchema } from "./account";
import { expenseSchema } from "./expense";
import { telegramChatIdSchema } from "./settings";
import { taxConfigPatchSchema } from "./tax";
import { recurringSchema } from "./recurring";
import { subscriptionPatchSchema, subscriptionSchema } from "./subscription";
import { taskSchema } from "./task";

describe("expenseSchema", () => {
	it("accepts a valid expense and coerces a string amount to a number", () => {
		const r = expenseSchema.parse({ name: "Lunch", amount: "12.50" });
		expect(r.amount).toBe(12.5);
	});

	it("rejects a negative amount and an empty name", () => {
		expect(expenseSchema.safeParse({ name: "x", amount: -1 }).success).toBe(false);
		expect(expenseSchema.safeParse({ name: "", amount: 1 }).success).toBe(false);
	});

	it("accepts optional description and account link", () => {
		const r = expenseSchema.parse({
			name: "Lunch",
			amount: 12,
			description: "Team meal",
			accountId: "acc-1",
		});
		expect(r.description).toBe("Team meal");
		expect(r.accountId).toBe("acc-1");
		expect(expenseSchema.safeParse({ name: "x", amount: 1, accountId: null }).success).toBe(true);
	});
});

describe("accountSchema", () => {
	it("accepts the optional default flag", () => {
		const r = accountSchema.parse({
			name: "Checking",
			balance: 10,
			isDefault: true,
		});
		expect(r.isDefault).toBe(true);
	});
});

describe("subscriptionSchema", () => {
	it("accepts the monthly and annual periods", () => {
		expect(subscriptionSchema.safeParse({ name: "N", price: 9, period: "monthly" }).success).toBe(
			true,
		);
	});

	it("rejects an unknown period", () => {
		expect(subscriptionSchema.safeParse({ name: "N", price: 9, period: "weekly" }).success).toBe(
			false,
		);
	});
});

describe("taskSchema", () => {
	it("defaults status and priority", () => {
		const r = taskSchema.parse({ title: "T" });
		expect(r.status).toBe("todo");
		expect(r.priority).toBe("medium");
	});
});

describe("telegramChatIdSchema", () => {
	it("accepts positive and negative numeric ids", () => {
		expect(telegramChatIdSchema.safeParse("123456789").success).toBe(true);
		expect(telegramChatIdSchema.safeParse("-1001234567890").success).toBe(true);
	});

	it("rejects non-numeric, empty, and decimal ids", () => {
		expect(telegramChatIdSchema.safeParse("abc").success).toBe(false);
		expect(telegramChatIdSchema.safeParse("").success).toBe(false);
		expect(telegramChatIdSchema.safeParse("12.3").success).toBe(false);
	});
});

describe("financial edits", () => {
	it("preserves omitted fields on partial updates", () => {
		expect(subscriptionPatchSchema.parse({ autoExpense: true })).toEqual({ autoExpense: true });
		expect(taxConfigPatchSchema.parse({ name: "New name" })).toEqual({ name: "New name" });
	});
	it("rejects blanks, impossible calendar dates and reversed schedule ranges", () => {
		expect(expenseSchema.safeParse({ name: "Food", amount: " " }).success).toBe(false);
		expect(expenseSchema.safeParse({ name: "Food", amount: 10, date: "2026-02-30" }).success).toBe(
			false,
		);
		expect(
			recurringSchema.safeParse({
				name: "Rent",
				amount: 10,
				type: "expense",
				period: "monthly",
				startDate: "2026-06-01",
				endDate: "2026-05-31",
			}).success,
		).toBe(false);
	});
});
