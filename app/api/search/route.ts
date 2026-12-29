import { NextResponse } from "next/server";
import { route } from "@/lib/api/handler";
import { requireUserId } from "@/lib/api/session";
import { prisma } from "@/lib/db";
import { matchAndRank } from "@/lib/search/match";
import { ApiError } from "@/lib/api/errors";

export const GET = route(async (req) => {
	const userId = await requireUserId();
	const query = new URL(req.url).searchParams.get("q")?.trim() ?? "";
	if (!query) return NextResponse.json([]);
	if (query.length > 160) throw new ApiError(400, "Search term too long");
	const contains = { contains: query, mode: "insensitive" as const };
	const tags = { has: query };
	const options = { take: 25, orderBy: { updatedAt: "desc" as const } };
	const [
		bookmarks,
		notes,
		tasks,
		expenses,
		subscriptions,
		budgets,
		goals,
		accounts,
		taxes,
		income,
		recurring,
	] = await Promise.all([
		prisma.bookmark.findMany({
			...options,
			where: { userId, OR: [{ title: contains }, { url: contains }] },
			select: { id: true, title: true, url: true },
		}),
		prisma.note.findMany({
			...options,
			where: { userId, OR: [{ title: contains }, { tags }] },
			select: { id: true, title: true, tags: true },
		}),
		prisma.task.findMany({
			...options,
			where: { userId, title: contains },
			select: { id: true, title: true, status: true },
		}),
		prisma.expense.findMany({
			...options,
			where: { userId, OR: [{ name: contains }, { tags }] },
			select: { id: true, name: true, tags: true },
		}),
		prisma.subscription.findMany({
			...options,
			where: { userId, OR: [{ name: contains }, { tags }] },
			select: { id: true, name: true, tags: true },
		}),
		prisma.budget.findMany({
			...options,
			where: { userId, OR: [{ name: contains }, { tags }] },
			select: { id: true, name: true, tags: true },
		}),
		prisma.goal.findMany({
			...options,
			where: { userId, name: contains },
			select: { id: true, name: true },
		}),
		prisma.financialAccount.findMany({
			...options,
			where: { userId, OR: [{ name: contains }, { type: contains }] },
			select: { id: true, name: true, type: true },
		}),
		prisma.taxRecord.findMany({
			...options,
			where: { userId, OR: [{ description: contains }, { taxConfig: { name: contains } }] },
			select: { id: true, description: true, taxConfig: { select: { name: true } } },
		}),
		prisma.income.findMany({
			...options,
			where: { userId, OR: [{ description: contains }, { taxConfig: { name: contains } }] },
			select: { id: true, description: true, taxConfig: { select: { name: true } } },
		}),
		prisma.recurringTransaction.findMany({
			...options,
			where: { userId, OR: [{ name: contains }, { tags }] },
			select: { id: true, name: true, tags: true, type: true },
		}),
	]);
	function group(
		name: string,
		path: string,
		items: { id: string; label: string; sub?: string; external?: string }[],
	) {
		return matchAndRank(query, items, (x) => x.label + " " + (x.sub ?? "")).map((item) => ({
			key: name + ":" + item.id,
			group: name,
			label: item.label,
			sub: item.sub,
			href: item.external ?? path,
			external: !!item.external,
		}));
	}
	const tagged = (r: { id: string; name: string; tags: string[] }) => ({
		id: r.id,
		label: r.name,
		sub: r.tags.join(", "),
	});
	return NextResponse.json([
		...group(
			"Bookmarks",
			"/bookmarks",
			bookmarks.map((b) => ({
				id: b.id,
				label: b.title,
				sub: b.url,
				external: /^https?:\/\//i.test(b.url) ? b.url : undefined,
			})),
		),
		...group(
			"Notes",
			"/notes",
			notes.map((n) => ({ id: n.id, label: n.title, sub: n.tags.join(", ") })),
		),
		...group(
			"Tasks",
			"/tasks",
			tasks.map((t) => ({ id: t.id, label: t.title, sub: t.status.replace("_", " ") })),
		),
		...group("Expenses", "/expenses", expenses.map(tagged)),
		...group("Subscriptions", "/subscriptions", subscriptions.map(tagged)),
		...group("Limits", "/budgets", budgets.map(tagged)),
		...group(
			"Goals",
			"/net-worth",
			goals.map((g) => ({ id: g.id, label: g.name })),
		),
		...group(
			"Accounts",
			"/net-worth",
			accounts.map((a) => ({ id: a.id, label: a.name, sub: a.type })),
		),
		...group(
			"Tax records",
			"/taxes",
			taxes.map((t) => ({
				id: t.id,
				label: t.description ?? "Tax record",
				sub: t.taxConfig?.name,
			})),
		),
		...group(
			"Income",
			"/income",
			income.map((r) => ({ id: r.id, label: r.description ?? "Income", sub: r.taxConfig?.name })),
		),
		...group("Recurring", "/recurring", recurring.map(tagged)),
	]);
});
