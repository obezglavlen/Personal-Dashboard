import { NextResponse } from "next/server";
import { utcDay } from "@/lib/recurring-dates";
import { prisma } from "@/lib/db";
import { accountSchema } from "@/lib/validations/account";
import { bookmarkSchema } from "@/lib/validations/bookmark";
import { budgetSchema } from "@/lib/validations/budget";
import { calendarEventSchema } from "@/lib/validations/calendar";
import { expenseSchema } from "@/lib/validations/expense";
import { goalSchema } from "@/lib/validations/goal";
import { incomeSchema } from "@/lib/validations/income";
import { noteSchema } from "@/lib/validations/note";
import { recurringSchema, recurringPatchSchema } from "@/lib/validations/recurring";
import { subscriptionSchema, subscriptionPatchSchema } from "@/lib/validations/subscription";
import { taskSchema } from "@/lib/validations/task";
import { taxConfigSchema, taxConfigPatchSchema, taxRecordSchema } from "@/lib/validations/tax";
import {
	buildBudgetData,
	buildCalendarEventData,
	buildGoalData,
	buildRecurringData,
	buildSubscriptionData,
	buildTaskData,
} from "./build-data";
import {
	createAccount,
	financeTransaction,
	ownedAccount,
	moveBalance,
	validateAllocation,
} from "./finance";
import { crudHandlers } from "./crud";
import { ApiError } from "./errors";
import { parseBody } from "./json";
import { createLedgerEntry, deleteLedgerEntry, updateLedgerEntry } from "./ledger";
import { requireUserId } from "./session";

/**
 * Resource definitions: a single source of truth for each model's CRUD
 * behaviour, shared by the collection (`/route.ts`) and item (`/[id]/route.ts`)
 * route files. Decimal/Date serialization and date-field transforms live here.
 */

// biome-ignore lint/suspicious/noExplicitAny: serializers run over heterogeneous Prisma rows
type Row = any;

const iso = (d: Date) => d.toISOString();
const num = (v: unknown) => Number(v);
const numOrNull = (v: unknown) => (v != null ? Number(v) : null);

/**
 * Row serializers, hoisted to module scope so both `crudHandlers` (below) and
 * the data-export route (`/api/export`) produce identical JSON. Models without
 * Decimal/Date fields (bookmark, note, task) serialize as-is and need no entry.
 */
export const serializeSubscription = (s: Row) => ({
	id: s.id,
	name: s.name,
	price: num(s.price),
	period: s.period,
	startDate: iso(s.startDate),
	tags: s.tags,
	currency: s.currency,
	autoExpense: s.autoExpense,
	accountId: s.accountId,
	lastPostedAt: s.lastPostedAt ? iso(s.lastPostedAt) : null,
	createdAt: iso(s.createdAt),
	updatedAt: iso(s.updatedAt),
});

export const serializeTaxConfig = (c: Row) => ({
	id: c.id,
	userId: c.userId,
	name: c.name,
	rate: num(c.rate),
	staticAmount: numOrNull(c.staticAmount),
	currency: c.currency,
	createdAt: iso(c.createdAt),
	updatedAt: iso(c.updatedAt),
});

export const serializeTaxRecord = (r: Row) => ({
	id: r.id,
	userId: r.userId,
	taxConfigId: r.taxConfigId,
	status: r.status,
	paymentId: r.paymentId,
	payment: r.payment
		? { amount: num(r.payment.amount), currency: r.payment.currency, date: iso(r.payment.date) }
		: null,
	taxConfigName: r.taxConfig?.name ?? null,
	currency: r.currency,
	date: iso(r.date),
	amount: numOrNull(r.amount),
	description: r.description,
	createdAt: iso(r.createdAt),
	updatedAt: iso(r.updatedAt),
});

export const serializeIncome = (r: Row) => ({
	id: r.id,
	userId: r.userId,
	taxConfigId: r.taxConfigId,
	taxConfigName: r.taxConfig?.name ?? null,
	currency: r.currency,
	date: iso(r.date),
	amount: numOrNull(r.amount),
	description: r.description,
	accountId: r.accountId,
	accountAmount: numOrNull(r.accountAmount),
	createdAt: iso(r.createdAt),
	updatedAt: iso(r.updatedAt),
});

export const serializeExpense = (e: Row) => ({
	id: e.id,
	userId: e.userId,
	name: e.name,
	description: e.description,
	amount: num(e.amount),
	currency: e.currency,
	date: iso(e.date),
	tags: e.tags,
	monobankStatus: e.monobankStatus,
	accountId: e.accountId,
	accountAmount: numOrNull(e.accountAmount),
	createdAt: iso(e.createdAt),
	updatedAt: iso(e.updatedAt),
});

export const noteHandlers = crudHandlers({
	delegate: prisma.note,
	createSchema: noteSchema,
	updateSchema: noteSchema,
	orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
	tagsOf: (i) => i.tags,
});

export const bookmarkHandlers = crudHandlers({
	delegate: prisma.bookmark,
	createSchema: bookmarkSchema,
	updateSchema: bookmarkSchema,
	orderBy: { createdAt: "desc" },
});

export const taskHandlers = crudHandlers({
	delegate: prisma.task,
	createSchema: taskSchema,
	updateSchema: taskSchema.partial(),
	orderBy: [{ status: "asc" }, { createdAt: "desc" }],
	toCreateData: buildTaskData,
	toUpdateData: ({ dueDate, ...rest }) => ({
		...rest,
		...(dueDate !== undefined && {
			dueDate: dueDate ? new Date(dueDate) : null,
		}),
	}),
});

async function assertOwnedAccount(accountId: string | null | undefined, userId: string) {
	if (accountId == null) return;
	const account = await prisma.financialAccount.findFirst({
		where: { id: accountId, userId },
		select: { id: true },
	});
	if (!account) throw new ApiError(404, "Account not found");
}

function postingStart(enabled: boolean | undefined, choice?: "next" | "missed") {
	return enabled && choice === "next" ? { lastPostedAt: utcDay(new Date()) } : {};
}

export const subscriptionHandlers = crudHandlers({
	delegate: prisma.subscription,
	createSchema: subscriptionSchema,
	updateSchema: subscriptionPatchSchema,
	orderBy: [{ createdAt: "desc" }],
	serialize: serializeSubscription,
	toCreateData: async (input, userId) => {
		await assertOwnedAccount(input.accountId, userId);
		return {
			...buildSubscriptionData(input, userId),
			...postingStart(input.autoExpense, input.postingChoice),
		};
	},
	toUpdateData: async ({ startDate, postingChoice, ...rest }, userId) => {
		await assertOwnedAccount(rest.accountId, userId);
		return {
			...rest,
			...postingStart(rest.autoExpense, postingChoice),
			...(startDate !== undefined && {
				startDate: startDate ? new Date(startDate) : new Date(),
			}),
		};
	},
	tagsOf: (i) => i.tags,
});

export const taxConfigHandlers = crudHandlers({
	delegate: prisma.taxConfig,
	createSchema: taxConfigSchema,
	updateSchema: taxConfigPatchSchema,
	orderBy: { name: "asc" },
	serialize: serializeTaxConfig,
});

async function assertOwnedTaxConfig(taxConfigId: string | null | undefined, userId: string) {
	if (taxConfigId == null) return;
	const config = await prisma.taxConfig.findFirst({
		where: { id: taxConfigId, userId },
		select: { id: true },
	});
	if (!config) throw new ApiError(404, "Tax configuration not found");
}

export const taxRecordHandlers = crudHandlers({
	delegate: prisma.taxRecord,
	createSchema: taxRecordSchema,
	updateSchema: taxRecordSchema.partial(),
	orderBy: [{ date: "desc" }, { createdAt: "desc" }],
	include: { taxConfig: true, payment: { select: { amount: true, currency: true, date: true } } },
	serialize: serializeTaxRecord,
	toCreateData: async ({ month, year, ...rest }, userId) => {
		await assertOwnedTaxConfig(rest.taxConfigId, userId);
		return {
			...rest,
			date: new Date(Date.UTC(year, month - 1, 1)),
			userId,
		};
	},
	toUpdateData: async ({ month, year, ...rest }, userId) => {
		if ((month === undefined) !== (year === undefined))
			throw new ApiError(400, "Provide both month and year.");
		await assertOwnedTaxConfig(rest.taxConfigId, userId);
		return {
			...rest,
			...(month !== undefined &&
				year !== undefined && {
					date: new Date(Date.UTC(year, month - 1, 1)),
				}),
		};
	},
});

type ItemContext = { params: Promise<{ id: string }> };

const incomeBase = crudHandlers({
	delegate: prisma.income,
	createSchema: incomeSchema,
	updateSchema: incomeSchema.partial(),
	orderBy: [{ date: "desc" }, { createdAt: "desc" }],
	include: { taxConfig: true },
	serialize: serializeIncome,
});

export const incomeHandlers = {
	list: incomeBase.list,
	create: async (req: Request) => {
		const userId = await requireUserId();
		const input = await parseBody(req, incomeSchema);
		if (!input.currency) {
			const settings = await prisma.userSettings.findUnique({
				where: { userId },
				select: { currency: true },
			});
			input.currency = settings?.currency ?? "USD";
		}
		await assertOwnedTaxConfig(input.taxConfigId, userId);
		const row = await createLedgerEntry("income", userId, input);
		return NextResponse.json(serializeIncome(row), { status: 201 });
	},
	update: async (req: Request, ctx: ItemContext) => {
		const userId = await requireUserId();
		const { id } = await ctx.params;
		const input = await parseBody(req, incomeSchema.partial());
		await assertOwnedTaxConfig(input.taxConfigId, userId);
		const row = await updateLedgerEntry("income", userId, id, input);
		return NextResponse.json(serializeIncome(row));
	},
	remove: async (_req: Request, ctx: ItemContext) => {
		const userId = await requireUserId();
		const { id } = await ctx.params;
		await deleteLedgerEntry("income", userId, id);
		return NextResponse.json({ success: true });
	},
};

export const serializeBudget = (b: Row) => ({
	id: b.id,
	userId: b.userId,
	name: b.name,
	amount: num(b.amount),
	currency: b.currency,
	period: b.period,
	tags: b.tags,
	createdAt: iso(b.createdAt),
	updatedAt: iso(b.updatedAt),
});

export const serializeAccount = (a: Row) => ({
	id: a.id,
	userId: a.userId,
	name: a.name,
	type: a.type,
	balance: num(a.balance),
	currency: a.currency,
	isDefault: a.isDefault,
	createdAt: iso(a.createdAt),
	updatedAt: iso(a.updatedAt),
});

export const serializeGoal = (g: Row) => ({
	id: g.id,
	userId: g.userId,
	name: g.name,
	accountId: g.accountId,
	target: num(g.target),
	current: num(g.current),
	currency: g.currency,
	createdAt: iso(g.createdAt),
	updatedAt: iso(g.updatedAt),
});

const accountBase = crudHandlers({
	delegate: prisma.financialAccount,
	createSchema: accountSchema,
	updateSchema: accountSchema.partial(),
	orderBy: [{ createdAt: "desc" }],
	serialize: serializeAccount,
});

export const accountHandlers = {
	list: accountBase.list,
	async create(req: Request) {
		const userId = await requireUserId();
		const input = await parseBody(req, accountSchema);
		return NextResponse.json(serializeAccount(await createAccount(userId, input)), { status: 201 });
	},
	async update(req: Request, ctx: ItemContext) {
		const userId = await requireUserId();
		const { id } = await ctx.params;
		const { balance, expectedBalance, expectedCurrency, ...data } = await parseBody(
			req,
			accountSchema.partial().extend({
				expectedBalance: accountSchema.shape.balance.optional(),
				expectedCurrency: accountSchema.shape.currency,
			}),
		);
		const row = await financeTransaction(userId, async (tx) => {
			const current = await ownedAccount(tx, userId, id);
			if (
				(expectedBalance !== undefined && expectedBalance !== Number(current.balance)) ||
				(expectedCurrency !== undefined && expectedCurrency !== current.currency)
			) {
				throw new ApiError(
					409,
					"Account balance or currency changed. Reopen the account and check the latest values.",
				);
			}
			if (data.currency && data.currency !== current.currency) {
				// A currency edit corrects the denomination of existing account amounts;
				// it does not convert them. Linked allocations use the same denomination.
				await tx.accountMovement.updateMany({
					where: { userId, accountId: id, kind: { in: ["opening", "reconciliation"] } },
					data: { currency: data.currency },
				});
				await tx.goal.updateMany({
					where: { userId, accountId: id },
					data: { currency: data.currency },
				});
			}
			if (data.isDefault)
				await tx.financialAccount.updateMany({
					where: { userId, isDefault: true },
					data: { isDefault: false },
				});
			if (balance !== undefined)
				await moveBalance(tx, userId, id, balance - Number(current.balance), {
					kind: "reconciliation",
					label: "Reconciled balance",
					date: new Date(),
					currency: data.currency ?? current.currency,
					amount: balance,
				});
			return tx.financialAccount.update({ where: { userId, id }, data });
		});
		return NextResponse.json(serializeAccount(row));
	},
	async remove(_req: Request, ctx: ItemContext) {
		const userId = await requireUserId();
		const { id } = await ctx.params;
		await financeTransaction(userId, async (tx) => {
			const account = await tx.financialAccount.findFirst({
				where: { userId, id },
				include: {
					_count: {
						select: {
							expenses: true,
							incomes: true,
							subscriptions: true,
							recurringTransactions: true,
							goals: true,
							sentTransfers: true,
							receivedTransfers: true,
						},
					},
				},
			});
			if (!account) throw new ApiError(404, "Account not found");
			if (
				Object.values(account._count).some((count) => count > 0) ||
				(await tx.accountMovement.findFirst({
					where: { userId, accountId: id, kind: { not: "opening" } },
				}))
			) {
				throw new ApiError(
					409,
					"This account has linked records. Open its statement to review activity and reassign schedules.",
				);
			}
			await tx.financialAccount.delete({ where: { userId, id } });
		});
		return NextResponse.json({ success: true });
	},
};

const goalBase = crudHandlers({
	delegate: prisma.goal,
	createSchema: goalSchema,
	updateSchema: goalSchema.partial(),
	orderBy: [{ createdAt: "desc" }],
	serialize: serializeGoal,
});

export const goalHandlers = {
	list: goalBase.list,
	remove: goalBase.remove,
	async create(req: Request) {
		const userId = await requireUserId();
		const data = buildGoalData(await parseBody(req, goalSchema), userId);
		const goal = await financeTransaction(userId, async (tx) => {
			if (data.accountId)
				await validateAllocation(tx, userId, data.accountId, data.currency, data.current);
			return tx.goal.create({ data });
		});
		return NextResponse.json(serializeGoal(goal), { status: 201 });
	},
	async update(req: Request, ctx: ItemContext) {
		const userId = await requireUserId();
		const { id } = await ctx.params;
		const data = await parseBody(req, goalSchema.partial());
		const row = await financeTransaction(userId, async (tx) => {
			const current = await tx.goal.findFirst({ where: { id, userId } });
			if (!current) throw new ApiError(404, "Goal not found");
			const accountId = data.accountId === undefined ? current.accountId : data.accountId;
			const currency = data.currency ?? current.currency;
			const allocated = data.current ?? Number(current.current);
			const transfers = await tx.transfer.aggregate({
				where: { userId, goalId: id, reversedAt: null },
				_sum: { received: true },
			});
			const funded = Number(transfers._sum.received ?? 0);
			if (
				funded > 0 &&
				(allocated < funded || accountId !== current.accountId || currency !== current.currency)
			) {
				throw new ApiError(409, "Reverse linked transfers before changing their allocation.");
			}
			if (accountId) await validateAllocation(tx, userId, accountId, currency, allocated, id);
			return tx.goal.update({ where: { id, userId }, data });
		});
		return NextResponse.json(serializeGoal(row));
	},
};

export const budgetHandlers = crudHandlers({
	delegate: prisma.budget,
	createSchema: budgetSchema,
	updateSchema: budgetSchema.partial(),
	orderBy: [{ createdAt: "desc" }],
	serialize: serializeBudget,
	toCreateData: buildBudgetData,
	tagsOf: (i) => i.tags,
});

const expenseBase = crudHandlers({
	delegate: prisma.expense,
	createSchema: expenseSchema,
	updateSchema: expenseSchema.partial(),
	orderBy: [{ date: "desc" }, { createdAt: "desc" }],
	serialize: serializeExpense,
});

export const expenseHandlers = {
	list: expenseBase.list,
	create: async (req: Request) => {
		const userId = await requireUserId();
		const input = await parseBody(req, expenseSchema);
		const row = await createLedgerEntry("expense", userId, input);
		return NextResponse.json(serializeExpense(row), { status: 201 });
	},
	update: async (req: Request, ctx: ItemContext) => {
		const userId = await requireUserId();
		const { id } = await ctx.params;
		const input = await parseBody(req, expenseSchema.partial());
		const row = await updateLedgerEntry("expense", userId, id, input);
		return NextResponse.json(serializeExpense(row));
	},
	remove: async (_req: Request, ctx: ItemContext) => {
		const userId = await requireUserId();
		const { id } = await ctx.params;
		await deleteLedgerEntry("expense", userId, id);
		return NextResponse.json({ success: true });
	},
};

export const serializeRecurring = (r: Row) => ({
	id: r.id,
	userId: r.userId,
	name: r.name,
	amount: num(r.amount),
	type: r.type,
	period: r.period,
	startDate: iso(r.startDate),
	endDate: r.endDate ? iso(r.endDate) : null,
	currency: r.currency,
	tags: r.tags,
	autoPost: r.autoPost,
	accountId: r.accountId,
	lastPostedAt: r.lastPostedAt ? iso(r.lastPostedAt) : null,
	createdAt: iso(r.createdAt),
	updatedAt: iso(r.updatedAt),
});

export const recurringHandlers = crudHandlers({
	delegate: prisma.recurringTransaction,
	createSchema: recurringSchema,
	updateSchema: recurringPatchSchema,
	orderBy: [{ createdAt: "desc" }],
	serialize: serializeRecurring,
	toCreateData: async (input, userId) => {
		await assertOwnedAccount(input.accountId, userId);
		const data = buildRecurringData(input, userId);
		if (data.endDate && utcDay(data.endDate) < utcDay(data.startDate))
			throw new ApiError(400, "End date must follow the start date.");
		return { ...data, ...postingStart(input.autoPost, input.postingChoice) };
	},
	toUpdateData: async ({ startDate, endDate, postingChoice, ...rest }, userId, id) => {
		if (startDate !== undefined || endDate !== undefined) {
			const prior = await prisma.recurringTransaction.findFirst({ where: { id, userId } });
			if (!prior) throw new ApiError(404, "Schedule not found");
			const start = startDate ? new Date(startDate) : prior.startDate;
			const end = endDate === undefined ? prior.endDate : endDate ? new Date(endDate) : null;
			if (end && utcDay(end) < utcDay(start))
				throw new ApiError(400, "End date must follow the start date.");
		}
		await assertOwnedAccount(rest.accountId, userId);
		return {
			...rest,
			...postingStart(rest.autoPost, postingChoice),
			...(startDate !== undefined && {
				startDate: startDate ? new Date(startDate) : new Date(),
			}),
			...(endDate !== undefined && {
				endDate: endDate ? new Date(endDate) : null,
			}),
		};
	},
	tagsOf: (i) => i.tags,
});

export const serializeCalendarEvent = (e: Row) => ({
	id: e.id,
	userId: e.userId,
	title: e.title,
	description: e.description,
	location: e.location,
	startAt: iso(e.startAt),
	endAt: e.endAt ? iso(e.endAt) : null,
	allDay: e.allDay,
	recurrence: e.recurrence,
	recurrenceEnd: e.recurrenceEnd ? iso(e.recurrenceEnd) : null,
	reminderMinutes: e.reminderMinutes,
	tags: e.tags,
	seriesId: e.seriesId,
	overrideDate: e.overrideDate ? iso(e.overrideDate) : null,
	canceled: e.canceled,
	createdAt: iso(e.createdAt),
	updatedAt: iso(e.updatedAt),
});

// Only `list` and `create` are used from here; scoped update/delete live in
// lib/calendar/service.ts (Google-style this/following/all semantics).
export const calendarEventHandlers = crudHandlers({
	delegate: prisma.calendarEvent,
	createSchema: calendarEventSchema,
	updateSchema: calendarEventSchema.partial(),
	orderBy: [{ startAt: "asc" }],
	serialize: serializeCalendarEvent,
	toCreateData: (input, userId) => {
		const data = buildCalendarEventData(input, userId);
		if (data.endAt && data.endAt < data.startAt) throw new ApiError(400, "End must follow start.");
		if (data.recurrenceEnd && utcDay(data.recurrenceEnd) < utcDay(data.startAt))
			throw new ApiError(400, "Repeat end must follow start.");
		return data;
	},
	tagsOf: (i) => i.tags,
});
