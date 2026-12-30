import type { Tx } from "./finance";
import { prisma } from "@/lib/db";
import { normalizeTags } from "@/lib/tags";

/**
 * Server-side tag catalog. `syncTags` upserts every tag a record uses into the
 * per-user `Tag` table (deduped by the `(userId, name)` unique index), so a tag
 * used in any modal is suggested in all of them. `listTags` returns the catalog
 * for the `/api/tags` autocomplete source.
 */

export async function syncTags(
	userId: string,
	tags: readonly (string | null | undefined)[] | null | undefined,
	tx: Pick<Tx, "tag"> = prisma,
): Promise<void> {
	const names = normalizeTags(tags);
	if (names.length === 0) return;

	// The (userId, name) unique index is case-sensitive, so an exact-match
	// createMany would still let "Food" and "food" coexist. Drop any name that
	// already matches an existing tag case-insensitively before inserting.
	const existing = await tx.tag.findMany({ where: { userId }, select: { name: true } });
	const existingKeys = new Set(existing.map((t) => t.name.toLowerCase()));
	const newNames = names.filter((name) => !existingKeys.has(name.toLowerCase()));
	if (newNames.length === 0) return;

	await tx.tag.createMany({
		data: newNames.map((name) => ({ userId, name })),
		skipDuplicates: true,
	});
}

export async function listTags(userId: string, byUsage = false): Promise<string[]> {
	if (byUsage) {
		// Count each record once per tag, including older mixed-case tag names.
		const rows = await prisma.$queryRaw<{ name: string }[]>`
			WITH records AS (
				SELECT tags FROM "Expense" WHERE "userId" = ${userId}
				UNION ALL SELECT tags FROM "Budget" WHERE "userId" = ${userId}
				UNION ALL SELECT tags FROM "Subscription" WHERE "userId" = ${userId}
				UNION ALL SELECT tags FROM "RecurringTransaction" WHERE "userId" = ${userId}
				UNION ALL SELECT tags FROM "CalendarEvent" WHERE "userId" = ${userId}
				UNION ALL SELECT tags FROM "Note" WHERE "userId" = ${userId}
			), usage AS (
				SELECT key, count(*) AS total
				FROM records CROSS JOIN LATERAL (
					SELECT DISTINCT lower(tag) AS key FROM unnest(records.tags) AS tag
				) AS names
				GROUP BY key
			)
			SELECT t.name FROM "Tag" t
			LEFT JOIN usage ON usage.key = lower(t.name)
			WHERE t."userId" = ${userId}
			ORDER BY usage.total DESC NULLS LAST, t.name ASC
		`;
		return normalizeTags(rows.map((row) => row.name));
	}

	const rows = await prisma.tag.findMany({
		where: { userId },
		select: { name: true },
		orderBy: { name: "asc" },
	});
	return rows.map((r) => r.name);
}
