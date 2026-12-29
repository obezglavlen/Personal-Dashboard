import { entryAmount, currencyCode, calendarDate } from "./money";
import { z } from "zod";

export const expenseSchema = z.object({
	name: z.string().min(1, "Name required").max(120),
	description: z.string().max(500).optional().nullable(),
	amount: entryAmount.pipe(z.number().nonnegative("Amount must be >= 0").finite()),
	currency: currencyCode.optional(),
	date: calendarDate.optional(),
	tags: z.array(z.string().min(1).max(40)).max(20).optional(),
	// Omitted/null selects the default on create. skipAccount forces an unlinked entry.
	skipAccount: z.boolean().optional(),
	accountId: z.string().min(1).optional().nullable(),
});

export type ExpenseInput = z.infer<typeof expenseSchema>;
