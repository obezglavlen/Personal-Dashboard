import { money, currencyCode } from "./money";
import { z } from "zod";

export const goalSchema = z.object({
	accountId: z.string().min(1).nullable().optional(),
	name: z.string().min(1, "Name required").max(120),
	target: money.pipe(z.number().positive("Target must be > 0")),
	current: money.pipe(z.number().nonnegative("Current must be >= 0")).optional(),
	currency: currencyCode.optional(),
});

export type GoalInput = z.infer<typeof goalSchema>;
