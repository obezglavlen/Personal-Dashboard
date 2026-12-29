import { Prisma } from "@/generated/prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/api/errors";
import { financeTransaction } from "@/lib/api/finance";
import { accountSchema } from "@/lib/validations/account";
import { bookmarkSchema } from "@/lib/validations/bookmark";
import { budgetSchema } from "@/lib/validations/budget";
import { calendarEventSchema } from "@/lib/validations/calendar";
import { expenseSchema } from "@/lib/validations/expense";
import { goalSchema } from "@/lib/validations/goal";
import { incomeSchema } from "@/lib/validations/income";
import { calendarDate, currencyCode, money } from "@/lib/validations/money";
import { noteSchema } from "@/lib/validations/note";
import { recurringFields } from "@/lib/validations/recurring";
import { subscriptionSchema } from "@/lib/validations/subscription";
import { taskSchema } from "@/lib/validations/task";
import { taxConfigSchema, taxRecordSchema } from "@/lib/validations/tax";

const id = z.string().min(1);
const date = calendarDate.transform((d) => new Date(d));
const timestamps = { id, createdAt: date, updatedAt: date };
const schedule = { ...timestamps, startDate: date, lastPostedAt: date.nullable() };
const entry = { ...timestamps, date, accountAmount: money.nullable() };
const settings = z.object({
	theme: z.enum(["light", "dark", "system"]),
	currency: currencyCode,
	dashboardLayout: z.object({ order: z.array(id), hidden: z.array(id) }).nullable(),
	navLayout: z.object({ order: z.array(id) }).nullable(),
	notifyEvents: z.boolean(),
	notifyTasks: z.boolean(),
	notifyBudgets: z.boolean(),
	notifyRenewals: z.boolean(),
	notifyInsights: z.boolean(),
	notifyTotalNet: z.boolean(),
	budgetAlertThreshold: z.number().int().min(1).max(100),
	lastInsightAt: date.nullable(),
});
const backup = z.object({
	bookmarks: z.array(
		bookmarkSchema.extend({
			...timestamps,
			description: z.string().nullable(),
			favicon: z.string().nullable(),
		}),
	),
	notes: z.array(noteSchema.extend(timestamps)),
	tasks: z.array(
		taskSchema.extend({
			...timestamps,
			dueDate: date.nullable(),
			description: z.string().nullable(),
		}),
	),
	accounts: z.array(accountSchema.extend({ ...timestamps, currency: currencyCode })),
	subscriptions: z.array(subscriptionSchema.omit({ postingChoice: true }).extend(schedule)),
	recurring: z.array(
		recurringFields.omit({ postingChoice: true }).extend({ ...schedule, endDate: date.nullable() }),
	),
	budgets: z.array(budgetSchema.extend(timestamps)),
	configs: z.array(taxConfigSchema.extend(timestamps)),
	income: z.array(incomeSchema.omit({ skipAccount: true }).extend(entry)),
	expenses: z.array(expenseSchema.omit({ skipAccount: true }).extend(entry)),
	taxes: z.array(
		taxRecordSchema.omit({ month: true, year: true }).extend({
			...timestamps,
			date,
			status: z.enum(["review", "estimated", "paid"]),
			paymentId: id.nullable(),
		}),
	),
	goals: z.array(goalSchema.extend(timestamps)),
	transfers: z.array(
		z.object({
			id,
			fromId: id,
			toId: id,
			sent: money,
			received: money,
			date,
			reversedAt: date.nullable(),
			goalId: id.nullable(),
		}),
	),
	movements: z.array(
		z.object({
			id,
			accountId: id,
			kind: id,
			sourceId: id.nullable(),
			label: z.string(),
			date,
			amount: money,
			currency: currencyCode,
			delta: money,
			createdAt: date,
		}),
	),
	postings: z.array(
		z.object({
			id,
			kind: z.enum(["subscription", "recurring"]),
			scheduleId: id,
			date,
			entryId: id,
		}),
	),
	calendars: z.array(
		calendarEventSchema.extend({
			...timestamps,
			startAt: date,
			endAt: date.nullable(),
			recurrenceEnd: date.nullable(),
			seriesId: id.nullable(),
			overrideDate: date.nullable(),
			canceled: z.boolean(),
		}),
	),
	snapshots: z.array(
		z.object({ id, date, createdAt: date, byCurrency: z.record(currencyCode, z.number()) }),
	),
	tags: z.array(z.object({ id, name: id, createdAt: date })),
	settings: settings.nullable(),
});
type Backup = z.infer<typeof backup>;

export async function personalBackup(userId: string) {
	const where = { userId };
	const data = await prisma.$transaction(
		async (tx) => {
			const prefs = await tx.userSettings.findUnique({
				where,
				omit: { telegramChatId: true, id: true, userId: true },
			});
			return {
				bookmarks: await tx.bookmark.findMany({ where }),
				notes: await tx.note.findMany({ where }),
				tasks: await tx.task.findMany({ where }),
				accounts: await tx.financialAccount.findMany({ where }),
				subscriptions: await tx.subscription.findMany({ where }),
				recurring: await tx.recurringTransaction.findMany({ where }),
				budgets: await tx.budget.findMany({ where }),
				configs: await tx.taxConfig.findMany({ where }),
				income: await tx.income.findMany({ where }),
				expenses: await tx.expense.findMany({ where }),
				taxes: await tx.taxRecord.findMany({ where }),
				goals: await tx.goal.findMany({ where }),
				transfers: await tx.transfer.findMany({ where }),
				movements: await tx.accountMovement.findMany({ where }),
				postings: await tx.postedOccurrence.findMany({ where }),
				calendars: await tx.calendarEvent.findMany({ where }),
				snapshots: await tx.netWorthSnapshot.findMany({ where }),
				tags: await tx.tag.findMany({ where }),
				settings: prefs,
			};
		},
		{ isolationLevel: "RepeatableRead", timeout: 20000 },
	);
	return { version: 2, exportedAt: new Date(), data };
}

function remap(data: Backup, userId: string) {
	const mapping = new Map<string, string>();
	const ids = new Map<string, Set<string>>();
	for (const [name, rows] of Object.entries(data)) {
		if (!Array.isArray(rows)) continue;
		const keys = new Set<string>();
		for (const row of rows) {
			if (mapping.has(row.id)) throw new ApiError(400, "Duplicate backup ID");
			mapping.set(row.id, randomUUID());
			keys.add(row.id);
		}
		ids.set(name, keys);
	}
	function ref(name: string, key: string) {
		if (!ids.get(name)?.has(key)) throw new ApiError(400, "Missing reference in " + name);
		return mapping.get(key)!;
	}
	function optional(name: string, key?: string | null) {
		return key ? ref(name, key) : null;
	}
	// A removed schedule or transaction can still be referenced by the audit history.
	function history(key: string) {
		if (!mapping.has(key)) mapping.set(key, randomUUID());
		return mapping.get(key)!;
	}
	function owned<T extends { id: string }>(rows: T[]) {
		return rows.map((row) => ({ ...row, userId, id: mapping.get(row.id)! }));
	}
	const account = <T extends { id: string; accountId?: string | null }>(rows: T[]) =>
		owned(rows).map((r) => ({ ...r, accountId: optional("accounts", r.accountId) }));
	const totals = new Map<string, number>();
	for (const movement of data.movements) {
		const current = totals.get(movement.accountId) ?? 0;
		totals.set(movement.accountId, current + Math.round(movement.delta * 100));
	}
	for (const row of data.accounts) {
		if (totals.get(row.id) !== Math.round(row.balance * 100))
			throw new ApiError(400, "Statement and balance disagree for " + row.name);
	}
	for (const row of data.recurring) {
		if (row.endDate && row.endDate < row.startDate)
			throw new ApiError(400, "Invalid recurring dates");
	}
	for (const tax of data.taxes) {
		if ((tax.status === "paid") !== !!tax.paymentId)
			throw new ApiError(400, "Invalid tax payment status");
	}
	return {
		bookmarks: owned(data.bookmarks),
		notes: owned(data.notes),
		tasks: owned(data.tasks),
		accounts: owned(data.accounts),
		budgets: owned(data.budgets),
		configs: owned(data.configs),
		subscriptions: account(data.subscriptions),
		recurring: account(data.recurring),
		expenses: account(data.expenses),
		goals: account(data.goals),
		income: account(data.income).map((r) => ({
			...r,
			taxConfigId: optional("configs", r.taxConfigId),
		})),
		taxes: owned(data.taxes).map((r) => ({
			...r,
			taxConfigId: optional("configs", r.taxConfigId),
			paymentId: optional("expenses", r.paymentId),
		})),
		transfers: owned(data.transfers).map((r) => ({
			...r,
			fromId: ref("accounts", r.fromId),
			toId: ref("accounts", r.toId),
			goalId: optional("goals", r.goalId),
		})),
		movements: owned(data.movements).map((r) => ({
			...r,
			accountId: ref("accounts", r.accountId),
			sourceId: r.sourceId ? history(r.sourceId) : null,
		})),
		postings: owned(data.postings).map((r) => ({
			...r,
			entryId: history(r.entryId),
			scheduleId: history(r.scheduleId),
		})),
		calendars: owned(data.calendars).map((r) => ({
			...r,
			seriesId: optional("calendars", r.seriesId),
		})),
		snapshots: owned(data.snapshots),
		tags: owned(data.tags),
	};
}

export async function restoreBackup(userId: string, raw: unknown) {
	const parsed = backup.safeParse(raw);
	if (!parsed.success)
		throw new ApiError(400, "Invalid backup at " + parsed.error.issues[0].path.join("."));
	const data = remap(parsed.data, userId);
	const where = { userId };
	await financeTransaction(userId, async (tx) => {
		await tx.sentReminder.deleteMany({ where });
		await tx.postedOccurrence.deleteMany({ where });
		await tx.accountMovement.deleteMany({ where });
		await tx.transfer.deleteMany({ where });
		await tx.taxRecord.deleteMany({ where });
		await tx.expense.deleteMany({ where });
		await tx.income.deleteMany({ where });
		await tx.taxConfig.deleteMany({ where });
		await tx.subscription.deleteMany({ where });
		await tx.recurringTransaction.deleteMany({ where });
		await tx.goal.deleteMany({ where });
		await tx.financialAccount.deleteMany({ where });
		await tx.netWorthSnapshot.deleteMany({ where });
		await tx.budget.deleteMany({ where });
		await tx.bookmark.deleteMany({ where });
		await tx.task.deleteMany({ where });
		await tx.note.deleteMany({ where });
		await tx.calendarEvent.deleteMany({ where });
		await tx.tag.deleteMany({ where });
		await tx.bookmark.createMany({ data: data.bookmarks });
		await tx.note.createMany({ data: data.notes });
		await tx.task.createMany({ data: data.tasks });
		await tx.financialAccount.createMany({ data: data.accounts });
		await tx.taxConfig.createMany({ data: data.configs });
		await tx.budget.createMany({ data: data.budgets });
		await tx.subscription.createMany({ data: data.subscriptions });
		await tx.recurringTransaction.createMany({ data: data.recurring });
		await tx.goal.createMany({ data: data.goals });
		await tx.income.createMany({ data: data.income });
		await tx.expense.createMany({ data: data.expenses });
		await tx.taxRecord.createMany({ data: data.taxes });
		await tx.transfer.createMany({ data: data.transfers });
		await tx.accountMovement.createMany({ data: data.movements });
		await tx.postedOccurrence.createMany({ data: data.postings });
		await tx.calendarEvent.createMany({ data: data.calendars });
		await tx.tag.createMany({ data: data.tags });
		await tx.netWorthSnapshot.createMany({ data: data.snapshots });
		const prefs = parsed.data.settings;
		if (prefs) {
			const { dashboardLayout, navLayout, ...rest } = prefs;
			const settingsData = {
				...rest,
				dashboardLayout: dashboardLayout ?? Prisma.DbNull,
				navLayout: navLayout ?? Prisma.DbNull,
			};
			await tx.userSettings.upsert({
				where,
				create: { userId, ...settingsData },
				update: settingsData,
			});
		}
	});
	return {
		version: 2,
		mode: "replace",
		skipped: 0,
		imported: Object.fromEntries(Object.entries(data).map(([key, rows]) => [key, rows.length])),
	};
}
