import { prisma } from "@/lib/db";
import { autoPostDueDates, type Period } from "@/lib/recurring-dates";
import { financeTransaction, moveBalance } from "./finance";
import { resolvePostingCharge } from "./ledger";
import { ApiError } from "./errors";
import { syncTags } from "./tags";

export async function postDue(kind: "subscription" | "recurring", userId?: string) {
	const scope = userId ? { userId } : {};
	const select = { id: true, userId: true, name: true };
	const schedules =
		kind === "subscription"
			? await prisma.subscription.findMany({ where: { ...scope, autoExpense: true }, select })
			: await prisma.recurringTransaction.findMany({ where: { ...scope, autoPost: true }, select });
	const now = new Date();
	const failed: { id: string; name: string; message: string }[] = [];
	let posted = 0;
	for (const { id, userId: owner, name } of schedules) {
		try {
			posted += await financeTransaction(owner, async (tx) => {
				const where = { id, userId: owner };
				const row =
					kind === "subscription"
						? await tx.subscription.findFirst({ where: { ...where, autoExpense: true } })
						: await tx.recurringTransaction.findFirst({ where: { ...where, autoPost: true } });
				if (!row) return 0;
				const due = autoPostDueDates({ ...row, period: row.period as Period }, now);
				if (!due.length) return 0;
				const amount = "price" in row ? row.price : row.amount;
				const income = "type" in row && row.type === "income";
				const charge = await resolvePostingCharge(
					tx,
					owner,
					row.accountId,
					Number(amount),
					row.currency,
				);
				const tags = [...new Set([...row.tags, kind])];
				if (!income) await syncTags(owner, tags, tx);
				const prior = await tx.postedOccurrence.findMany({
					where: { userId: owner, kind, scheduleId: id, date: { in: due } },
					select: { date: true },
				});
				const postedDates = new Set(prior.map((r) => r.date.getTime()));
				let count = 0;
				for (const date of due) {
					if (postedDates.has(date.getTime())) continue;
					const data = { userId: owner, amount, currency: row.currency, date, ...charge };
					const entry = income
						? await tx.income.create({ data: { ...data, description: row.name } })
						: await tx.expense.create({ data: { ...data, name: row.name, tags } });
					await tx.postedOccurrence.create({
						data: {
							userId: owner,
							kind,
							scheduleId: id,
							date,
							entryId: entry.id,
						},
					});
					if (charge)
						await moveBalance(
							tx,
							owner,
							charge.accountId,
							income ? charge.accountAmount : -charge.accountAmount,
							{
								kind: income ? "income" : "expense",
								sourceId: entry.id,
								label: row.name,
								date,
								amount: Number(amount),
								currency: row.currency,
							},
						);
					count++;
				}
				const data = { lastPostedAt: due[due.length - 1] };
				if (kind === "subscription") await tx.subscription.update({ where, data });
				else await tx.recurringTransaction.update({ where, data });
				return count;
			});
		} catch (error) {
			failed.push({
				id,
				name,
				message: error instanceof ApiError ? error.message : "Posting failed",
			});
			console.error("Schedule posting failed", { id, kind, error });
		}
	}
	return { posted, failed, count: schedules.length };
}
