import { NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/api/errors";
import { route } from "@/lib/api/handler";
import { requireUserId } from "@/lib/api/session";
import { createHash } from "node:crypto";
import { financeTransaction } from "@/lib/api/finance";
import { syncTags } from "@/lib/api/tags";
import { restoreBackup } from "@/lib/export/backup";

import { bookmarkSchema } from "@/lib/validations/bookmark";
import { expenseSchema } from "@/lib/validations/expense";
import { noteSchema } from "@/lib/validations/note";
import { subscriptionSchema } from "@/lib/validations/subscription";
import { taskSchema } from "@/lib/validations/task";
import { incomeSchema } from "@/lib/validations/income";
import { taxConfigSchema, taxRecordSchema } from "@/lib/validations/tax";
import { BACKUP_SCOPE, EXPORT_VERSION } from "@/lib/export/partial";

type Json = Record<string, unknown>;
type Tx = Prisma.TransactionClient;

const arr = (v: unknown): Json[] =>
	Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Json[]) : [];

const toDate = (v: unknown): Date => {
	const d = v ? new Date(v as string) : new Date();
	return Number.isNaN(d.getTime()) ? new Date() : d;
};

/**
 * Drop null-valued keys so exported raw rows (which carry explicit nulls for
 * empty optional columns, e.g. `description: null`) validate against the create
 * schemas, which use `.optional()` (rejects null) rather than `.nullable()`.
 */
const stripNulls = (row: Json): Json =>
	Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null));

async function handler(req: Request): Promise<Response> {
	const userId = await requireUserId();
	const url = new URL(req.url);
	const replace = url.searchParams.get("mode") === "replace";

	const body = (await req.json().catch(() => null)) as {
		version?: number;
		data?: Json;
	} | null;

	if (!body || typeof body !== "object" || !body.data) {
		throw new ApiError(400, "Invalid import file: missing data");
	}
	if (body.version === 2) {
		if (!replace) throw new ApiError(400, "Choose Restore personal backup for version 2.");
		return NextResponse.json(await restoreBackup(userId, body.data));
	}
	if (body.version !== EXPORT_VERSION) {
		throw new ApiError(
			400,
			`Unsupported export version ${body.version ?? "?"} (expected ${EXPORT_VERSION})`,
		);
	}

	const data = body.data;
	if (
		replace &&
		BACKUP_SCOPE.included.some(
			(key) =>
				!Array.isArray(data[key]) ||
				(data[key] as unknown[]).some(
					(row) => !row || typeof row !== "object" || Array.isArray(row),
				),
		)
	) {
		throw new ApiError(400, "Invalid replace file: missing or invalid included dataset");
	}
	if (replace) {
		// In version-1 exports these dates are always present. The normal merge
		// importer fills missing/invalid dates with today; doing that after a
		// destructive replace would silently move historical records.
		for (const [resource, field] of Object.entries({
			subscriptions: "startDate",
			expenses: "date",
			income: "date",
			taxRecords: "date",
		})) {
			if (
				(data[resource] as Json[]).some(
					(row) =>
						typeof row[field] !== "string" ||
						Number.isNaN(new Date(row[field] as string).getTime()),
				)
			) {
				throw new ApiError(
					400,
					`Invalid replace file: ${resource} contains a missing or invalid ${field}`,
				);
			}
		}
	}
	const imported: Record<string, number> = {};
	let skipped = 0;

	// Validate-and-build each row with the existing model schemas; rows that
	// fail validation are counted as skipped rather than aborting the import.
	function build<T>(
		key: string,
		schema: { safeParse(v: unknown): { success: boolean; data?: T } },
		make: (input: T, raw: Json) => unknown,
	): unknown[] {
		const out: unknown[] = [];
		for (const raw of arr(data[key])) {
			const parsed = schema.safeParse(stripNulls(raw));
			if (parsed.success) out.push(make(parsed.data as T, raw));
			else skipped++;
		}
		return out;
	}

	const bookmarks = build("bookmarks", bookmarkSchema, (i) => ({
		...i,
		userId,
	}));
	const notes = build("notes", noteSchema, (i) => ({ ...i, userId }));
	const tasks = build("tasks", taskSchema, (i) => {
		const { dueDate, ...rest } = i as { dueDate?: string };
		return { ...rest, dueDate: dueDate ? new Date(dueDate) : null, userId };
	});
	const subscriptions = build("subscriptions", subscriptionSchema, (i) => {
		// Financial accounts are not part of the backup, so account links are
		// dropped rather than pointing at an unrelated local account.
		const {
			startDate,
			accountId: _accountId,
			postingChoice: _,
			...rest
		} = i as {
			postingChoice?: string;
			startDate?: string;
			accountId?: string | null;
		};
		return { ...rest, autoExpense: false, startDate: toDate(startDate), userId };
	});
	const expenses = build("expenses", expenseSchema, (i) => {
		const {
			date,
			tags,
			currency,
			accountId: _accountId,
			accountAmount: _accountAmount,
			skipAccount: _,
			...rest
		} = i as {
			date?: string;
			tags?: string[];
			currency?: string;
			accountId?: string | null;
			accountAmount?: number | null;
			skipAccount?: boolean;
		};
		return {
			...rest,
			currency: currency ?? "USD",
			tags: tags ?? [],
			date: toDate(date),
			userId,
		};
	});

	// Tax configs are created first so their old ids can be remapped onto the
	// imported tax records (the only cross-reference in the dataset). Each row
	// keeps its source id alongside the create payload.
	const taxConfigs = build("taxConfigs", taxConfigSchema, (i, raw) => ({
		oldId: typeof raw.id === "string" ? raw.id : null,
		data: { ...i, userId },
	})) as Array<{ oldId: string | null; data: Json }>;

	const taxRecords = build(
		"taxRecords",
		{
			safeParse: (v: unknown) => {
				const r = (v ?? {}) as Json;
				const d = toDate(r.date);
				return taxRecordSchema.safeParse({
					...r,
					month: d.getUTCMonth() + 1,
					year: d.getUTCFullYear(),
				});
			},
		},
		(i) => {
			const { month, year, ...rest } = i as {
				month: number;
				year: number;
				taxConfigId?: string | null;
			};
			return {
				...rest,
				date: new Date(Date.UTC(year, month - 1, 1)),
				status: "review",
				userId,
			};
		},
	) as Array<Json & { taxConfigId?: string | null }>;

	const income = build(
		"income",
		{
			safeParse: (v: unknown) => {
				const r = (v ?? {}) as Json;
				return incomeSchema.safeParse({
					...r,
					date: toDate(r.date).toISOString(),
				});
			},
		},
		(i) => {
			const {
				date,
				accountId: _accountId,
				accountAmount: _accountAmount,
				skipAccount: _,
				...rest
			} = i as {
				date?: string;
				taxConfigId?: string | null;
				accountId?: string | null;
				accountAmount?: number | null;
				skipAccount?: boolean;
			};
			return {
				...rest,
				date: date ? new Date(date) : new Date(),
				userId,
			};
		},
	) as Array<Json & { taxConfigId?: string | null }>;

	if (replace && skipped > 0) {
		throw new ApiError(400, `Invalid replace file: ${skipped} row(s) would be skipped`);
	}
	if (replace) {
		const sourceConfigIds = new Set(taxConfigs.map(({ oldId }) => oldId));
		if (
			[...taxRecords, ...income].some(
				({ taxConfigId }) => taxConfigId && !sourceConfigIds.has(taxConfigId),
			)
		) {
			throw new ApiError(
				400,
				"Invalid replace file: tax record or income references a missing tax config",
			);
		}
	}

	const digest = createHash("sha256").update(JSON.stringify(data)).digest("hex");
	await financeTransaction(userId, async (tx: Tx) => {
		const prior = await tx.importedBundle.findUnique({
			where: { userId_digest: { userId, digest } },
		});
		if (prior) throw new ApiError(409, "This file was already imported.");
		await tx.importedBundle.create({ data: { userId, digest } });
		if (replace) {
			const linked = await Promise.all([
				tx.expense.findFirst({ where: { userId, accountId: { not: null } } }),
				tx.income.findFirst({ where: { userId, accountId: { not: null } } }),
				tx.subscription.findFirst({ where: { userId, accountId: { not: null } } }),
				tx.taxRecord.findFirst({ where: { userId, paymentId: { not: null } } }),
				tx.postedOccurrence.findFirst({ where: { userId } }),
			]);
			if (linked.some(Boolean))
				throw new ApiError(
					409,
					"This replacement would remove linked financial history. Use a personal backup for a full restore.",
				);
			// Delete in FK-safe order (records reference configs).
			await tx.taxRecord.deleteMany({ where: { userId } });
			await tx.income.deleteMany({ where: { userId } });
			await tx.taxConfig.deleteMany({ where: { userId } });
			await tx.expense.deleteMany({ where: { userId } });
			await tx.subscription.deleteMany({ where: { userId } });
			await tx.task.deleteMany({ where: { userId } });
			await tx.note.deleteMany({ where: { userId } });
			await tx.bookmark.deleteMany({ where: { userId } });
		}

		const createMany = async (
			delegate: { createMany(args: unknown): Promise<{ count: number }> },
			rows: unknown[],
			key: string,
		) => {
			if (rows.length === 0) {
				imported[key] = 0;
				return;
			}
			const res = await delegate.createMany({ data: rows });
			imported[key] = res.count;
		};

		await createMany(tx.bookmark, bookmarks, "bookmarks");
		await createMany(tx.note, notes, "notes");
		await createMany(tx.task, tasks, "tasks");
		await createMany(tx.subscription, subscriptions, "subscriptions");
		await createMany(tx.expense, expenses, "expenses");

		// Tax configs: reuse an existing same-named config (merge) or create a
		// new one, building the old->new id map for records.
		const configIdMap = new Map<string, string>();
		let configCount = 0;
		for (const { oldId, data: cfgData } of taxConfigs) {
			const name = (cfgData as { name: string }).name;
			const existing = await tx.taxConfig.findFirst({
				where: { userId, name },
			});
			const cfg =
				existing ??
				(await tx.taxConfig.create({
					data: cfgData as Prisma.TaxConfigUncheckedCreateInput,
				}));
			if (!existing) configCount++;
			if (oldId) configIdMap.set(oldId, cfg.id);
		}
		imported.taxConfigs = configCount;

		const remapConfig = <T extends Json & { taxConfigId?: string | null }>(r: T) => {
			const { taxConfigId, ...rest } = r;
			const mapped =
				taxConfigId && configIdMap.has(taxConfigId) ? configIdMap.get(taxConfigId) : null;
			return { ...rest, taxConfigId: mapped };
		};

		await createMany(tx.taxRecord, taxRecords.map(remapConfig), "taxRecords");
		await createMany(tx.income, income.map(remapConfig), "income");
		const options = { where: { userId }, select: { tags: true } };
		const tags = await Promise.all([
			tx.note.findMany(options),
			tx.expense.findMany(options),
			tx.subscription.findMany(options),
			tx.budget.findMany(options),
			tx.recurringTransaction.findMany(options),
			tx.calendarEvent.findMany(options),
		]);
		if (replace) await tx.tag.deleteMany({ where: { userId } });
		await syncTags(
			userId,
			tags.flatMap((rows) => rows.flatMap((row) => row.tags)),
			tx,
		);
	});

	return NextResponse.json({
		imported,
		skipped,
		mode: replace ? "replace" : "merge",
		scope: BACKUP_SCOPE,
	});
}

export const POST = route(handler);
