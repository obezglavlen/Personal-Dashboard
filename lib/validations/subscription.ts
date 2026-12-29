import { entryAmount, currencyCode, calendarDate, postingChoice } from "./money";
import { z } from "zod";

const subscriptionFields = z.object({
	name: z.string().min(1, "Name required").max(120),
	price: entryAmount.pipe(z.number().nonnegative("Price must be >= 0").finite()),
	period: z.enum(["monthly", "annual"]),
	startDate: calendarDate.optional(),
	tags: z.array(z.string().min(1).max(40)).max(20).optional(),
	currency: currencyCode.optional(),
	autoExpense: z.boolean().optional(),
	// Omitted/null = the user's default account at posting time.
	postingChoice,
	accountId: z.string().min(1).optional().nullable(),
});

export const subscriptionSchema = subscriptionFields.extend({
	currency: currencyCode.default("USD"),
});
export const subscriptionPatchSchema = subscriptionFields.partial();
export type SubscriptionInput = z.infer<typeof subscriptionSchema>;
