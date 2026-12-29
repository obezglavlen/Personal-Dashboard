import { z } from "zod";

export const currencyCode = z
	.string()
	.trim()
	.toUpperCase()
	.regex(/^[A-Z]{3}$/);
export const calendarDate = z.union([
	z.iso.date(),
	z.iso
		.datetime({ offset: true })
		.refine((value) => z.iso.date().safeParse(value.slice(0, 10)).success),
]);

export const money = z
	.union([z.number(), z.string().trim().min(1)])
	.transform(Number)
	.pipe(z.number().finite().gt(-1e12).lt(1e12).multipleOf(0.01));

export const entryAmount = money.pipe(z.number().lt(1e8));
export const postingChoice = z.enum(["next", "missed"]).optional();
