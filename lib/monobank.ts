import { z } from "zod";
import { financeTransaction } from "@/lib/api/finance";
import { insertLedgerEntry } from "@/lib/api/ledger";
import { prisma } from "@/lib/db";

const item = z.object({
	id: z.string().min(1).max(256),
	time: z.int().positive().max(253402300799),
	description: z.string(),
	mcc: z.int(),
	originalMcc: z.int().optional(),
	amount: z.int(),
	hold: z.boolean(),
});

export const event = z.object({
	type: z.literal("StatementItem"),
	data: z.object({ account: z.string(), statementItem: item }),
});

export const ownerEmail = () =>
	process.env.MONOBANK_OWNER_EMAIL ||
	process.env.ADMIN_EMAIL ||
	"admin@localhost.dev";

export async function activeLink() {
	return prisma.monobankLink.findFirst({
		where: {
			enabled: true,
			user: { email: ownerEmail() },
			account: { currency: "UAH" },
		},
	});
}

export async function bankAccounts() {
	const info = z
		.object({
			webHookUrl: z.string().nullish(),
			accounts: z.array(
				z.object({
					id: z.string(),
					type: z.string(),
					currencyCode: z.number(),
					maskedPan: z.array(z.string()).optional(),
				}),
			),
		})
		.parse(await bankRequest("client-info"));
	return {
		webHookUrl: info.webHookUrl,
		accounts: info.accounts.filter((account) => account.currencyCode === 980),
	};
}

export async function bankRequest(path: string, webHookUrl?: string) {
	const token = process.env.MONOBANK_TOKEN;
	if (!token) throw new Error("Missing MONOBANK_TOKEN");
	const response = await fetch(`https://api.monobank.ua/personal/${path}`, {
		headers: { "X-Token": token, "Content-Type": "application/json" },
		method: webHookUrl ? "POST" : "GET",
		body: webHookUrl ? JSON.stringify({ webHookUrl }) : undefined,
		redirect: "error",
		cache: "no-store",
		signal: AbortSignal.timeout(10000),
	});
	if (!response.ok)
		throw new Error(`Monobank returned HTTP ${response.status}`);
	return response.json();
}

const excludedCodes = new Set([
	0, 4829, 6010, 6011, 6012, 6051, 6536, 6537, 6538, 6540,
]);
const kyivDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv" });

function eligible(transaction: z.infer<typeof item>, start: number) {
	const { time, amount, mcc, originalMcc } = transaction;
	return (
		time * 1000 >= start &&
		amount < 0 &&
		!excludedCodes.has(mcc) &&
		!excludedCodes.has(originalMcc ?? mcc)
	);
}

function receiptKey(bankId: string, id: string) {
	return `monobank:${JSON.stringify([bankId, id])}`;
}

export async function importPurchase(
	bankId: string,
	transaction: z.infer<typeof item>,
) {
	const mapping = await activeLink();
	if (
		!mapping ||
		bankId !== mapping.bankId ||
		!eligible(transaction, mapping.startAt.getTime())
	)
		return false;
	const { id, time, amount, description } = transaction;
	const { userId } = mapping;
	// Keep the receipt even if the expense is later deleted. Backup digests use SHA-256.
	const digest = receiptKey(bankId, id);
	return financeTransaction(userId, async (tx) => {
		// Check the switch again under the same lock as settings changes.
		const current = await tx.monobankLink.findUnique({ where: { userId } });
		if (
			!current?.enabled ||
			current.bankId !== bankId ||
			current.accountId !== mapping.accountId ||
			time * 1000 < current.startAt.getTime()
		)
			return false;
		const receipt = await tx.importedBundle.findUnique({
			where: { userId_digest: { userId, digest } },
		});
		if (receipt) {
			if (!transaction.hold) {
				await tx.expense.updateMany({
					where: { userId, monobankDigest: digest, monobankStatus: "pending", amount: -amount / 100 },
					data: { monobankStatus: "paid" },
				});
			}
			return false;
		}
		await tx.financialAccount.findFirstOrThrow({
			where: { id: mapping.accountId, userId, currency: "UAH" },
		});
		const expense = await insertLedgerEntry(tx, "expense", userId, {
			accountId: mapping.accountId,
			name: description.trim().slice(0, 120) || "Monobank purchase",
			amount: -amount / 100,
			currency: "UAH",
			date: kyivDate.format(time * 1000),
			tags: ["Monobank"],
		});
		await tx.expense.update({
			where: { id: expense.id },
			data: { monobankDigest: digest, monobankStatus: transaction.hold ? "pending" : "paid" },
		});
		await tx.importedBundle.create({ data: { userId, digest } });
		return true;
	});
}

async function statement(bankId: string, start: number) {
	const now = Math.floor(Date.now() / 1000);
	const from = Math.max(Math.ceil(start / 1000), now - 31 * 86400);
	if (from >= now) return [];
	const entries = item
		.array()
		.parse(
			await bankRequest(
				`statement/${encodeURIComponent(bankId)}/${from}/${now}`,
			),
		);
	return entries;
}

export async function previewStatement(mapping: {
	bankId: string;
	accountId: string;
	start: number;
}) {
	const { bankId, accountId, start } = mapping;
	const { userId } = await prisma.financialAccount.findFirstOrThrow({
		where: { id: accountId, currency: "UAH" },
		select: { userId: true },
	});
	const entries = await statement(bankId, start);
	const candidates = new Map(
		entries
			.filter((entry) => eligible(entry, start))
			.map((entry) => [receiptKey(bankId, entry.id), entry]),
	);
	const receipts = await prisma.importedBundle.findMany({
		where: { userId, digest: { in: [...candidates.keys()] } },
		select: { digest: true },
	});
	for (const receipt of receipts) candidates.delete(receipt.digest);
	return {
		transactions: entries.length,
		pending: entries.filter((entry) => entry.hold).length,
		newExpenses: candidates.size,
		totalUAH:
			[...candidates.values()].reduce((sum, entry) => sum - entry.amount, 0) /
			100,
		truncated: entries.length >= 500,
	};
}

export async function syncStatement() {
	const link = await activeLink();
	if (!link) return { imported: 0, truncated: false, enabled: false };
	const { bankId } = link;
	const entries = await statement(bankId, link.startAt.getTime());
	let imported = 0;
	for (const entry of entries.reverse()) {
		if (await importPurchase(bankId, entry)) imported++;
	}
	return { imported, truncated: entries.length >= 500 };
}
