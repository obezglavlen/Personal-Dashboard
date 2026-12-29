import { entryAmount, currencyCode, calendarDate, postingChoice } from "./money";
import { z } from "zod";

export const recurringFields = z.object({
	name: z.string().min(1, "Name required").max(120),
	amount: entryAmount.pipe(z.number().nonnegative("Amount must be >= 0").finite()),
	type: z.enum(["income", "expense"]),
	period: z.enum(["monthly", "annual"]),
	startDate: calendarDate.optional(),
	endDate: calendarDate.optional().nullable(),
	currency: currencyCode.optional(),
	tags: z.array(z.string().min(1).max(40)).max(20).optional(),
	autoPost: z.boolean().optional(),
	// Omitted/null = the user's default account at posting time.
	postingChoice,
	accountId: z.string().min(1).optional().nullable(),
});

export const recurringPatchSchema = recurringFields.partial();
export const recurringSchema = recurringFields.refine(
	(r) =>
		!r.endDate || r.endDate.slice(0, 10) >= (r.startDate ?? new Date().toISOString()).slice(0, 10),
	{ path: ["endDate"], message: "End date must follow the start date." },
);
export type RecurringInput = z.infer<typeof recurringSchema>;
