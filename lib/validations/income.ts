import { entryAmount, currencyCode, calendarDate } from "./money";
import { z } from "zod";

export const incomeSchema = z.object({
	taxConfigId: z.string().min(1).optional().nullable(),
	date: calendarDate.optional(),
	amount: entryAmount.pipe(z.number().nonnegative()).optional().nullable(),
	currency: currencyCode.optional(),
	description: z.string().max(500).optional().nullable(),
	// Omitted/null selects the default on create. skipAccount forces an unlinked entry.
	skipAccount: z.boolean().optional(),
	accountId: z.string().min(1).optional().nullable(),
});
export type IncomeInput = z.infer<typeof incomeSchema>;
