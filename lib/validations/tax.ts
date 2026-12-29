import { money, entryAmount, currencyCode } from "./money";
import { z } from "zod";

const taxConfigFields = z.object({
	name: z.string().min(1).max(60),
	rate: money.pipe(z.number().min(0).max(100)).optional(),
	staticAmount: entryAmount.pipe(z.number().nonnegative()).optional().nullable(),
	currency: currencyCode.optional(),
});
export const taxConfigSchema = taxConfigFields.extend({
	rate: taxConfigFields.shape.rate.default(0),
	currency: currencyCode.default("USD"),
});
export const taxConfigPatchSchema = taxConfigFields.partial();
export type TaxConfigInput = z.infer<typeof taxConfigSchema>;

export const taxRecordSchema = z.object({
	taxConfigId: z.string().min(1).optional().nullable(),
	month: z.number().int().min(1).max(12),
	year: z.number().int().min(1900).max(3000),
	amount: entryAmount.pipe(z.number().nonnegative()).optional().nullable(),
	currency: currencyCode.optional(),
	description: z.string().max(500).optional().nullable(),
});
export type TaxRecordInput = z.infer<typeof taxRecordSchema>;
