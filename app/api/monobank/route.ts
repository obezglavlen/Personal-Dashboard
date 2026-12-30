import { createHmac } from "node:crypto";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { financeTransaction } from "@/lib/api/finance";
import { route } from "@/lib/api/handler";
import { requireUserId } from "@/lib/api/session";
import { prisma } from "@/lib/db";
import { bankAccounts, ownerEmail } from "@/lib/monobank";

async function owner() {
	const userId = await requireUserId();
	const user = await prisma.user.findFirst({
		where: { id: userId, email: ownerEmail() },
	});
	if (!user)
		throw new ApiError(
			403,
			"Monobank is available to the configured owner only.",
		);
	return userId;
}

export const GET = route(async () => {
	const userId = await owner();
	const [link, accounts] = await Promise.all([
		prisma.monobankLink.findUnique({
			where: { userId },
			select: { enabled: true, accountId: true, cardLabel: true, bankId: true },
		}),
		prisma.financialAccount.findMany({
			where: { userId, currency: "UAH" },
			select: { id: true, name: true },
			orderBy: { name: "asc" },
		}),
	]);
	return Response.json({
		link,
		accounts,
		configured: Boolean(process.env.MONOBANK_TOKEN),
	});
});

// Verify that the selected card came from this owner's client-info response
// without repeating the rate-limited request on every settings change.
function proof(userId: string, bankId: string, label: string) {
	const token = process.env.MONOBANK_TOKEN;
	if (!token)
		throw new ApiError(503, "Set MONOBANK_TOKEN on the server first.");
	return createHmac("sha256", token)
		.update(JSON.stringify([userId, bankId, label]))
		.digest("hex");
}

const selection = z.object({
	bankId: z.string().min(1).max(256),
	label: z.string().min(1).max(256),
	proof: z.string(),
	accountId: z.string().min(1),
});

export const POST = route(async () => {
	const userId = await owner();
	try {
		const { accounts, webHookUrl } = await bankAccounts();
		const cards = accounts.flatMap((a) => {
			if (!a.maskedPan?.length) return [];
			const label = [
				a.type,
				...a.maskedPan.map((pan) => `•••• ${pan.slice(-4)}`),
			].join(" · ");
			return { bankId: a.id, label, proof: proof(userId, a.id, label) };
		});
		const secret = process.env.MONOBANK_WEBHOOK_SECRET;
		const origin = process.env.NEXTAUTH_URL;
		const webhook = Boolean(
			secret &&
				origin &&
				webHookUrl === `${new URL(origin).origin}/api/monobank/${secret}`,
		);
		return Response.json({ cards, webhook });
	} catch (error) {
		if (error instanceof Error && error.message.endsWith("HTTP 429"))
			throw new ApiError(429, "Wait 60 seconds before testing again.");
		throw new ApiError(
			502,
			"Could not connect to monobank. Check the server token and try again.",
		);
	}
});

export const PUT = route(async (req) => {
	const userId = await owner();
	const { enabled, card: chosen } = z
		.object({ enabled: z.boolean(), card: selection.optional() })
		.parse(await req.json());
	if (chosen && chosen.proof !== proof(userId, chosen.bankId, chosen.label))
		throw new ApiError(400, "Test the connection again to refresh your cards.");
	return financeTransaction(userId, async (tx) => {
		const current = await tx.monobankLink.findUnique({ where: { userId } });
		if (!enabled) {
			if (current)
				await tx.monobankLink.update({
					where: { userId },
					data: { enabled: false },
				});
			return Response.json({ enabled: false });
		}
		if (!process.env.MONOBANK_TOKEN)
			throw new ApiError(503, "Set MONOBANK_TOKEN on the server first.");
		const bankId = chosen?.bankId ?? current?.bankId;
		const cardLabel = chosen?.label ?? current?.cardLabel;
		const accountId = chosen?.accountId ?? current?.accountId;
		if (!bankId || !cardLabel || !accountId)
			throw new ApiError(400, "Choose a card and a dashboard account.");
		const account = await tx.financialAccount.findFirst({
			where: { id: accountId, userId, currency: "UAH" },
		});
		if (!account) throw new ApiError(400, "Choose one of your UAH accounts.");
		const sameLink =
			current?.enabled &&
			current.bankId === bankId &&
			current.accountId === accountId;
		const data = {
			bankId,
			cardLabel,
			accountId,
			enabled,
			startAt: sameLink ? current.startAt : new Date(),
		};
		await tx.monobankLink.upsert({
			where: { userId },
			create: { userId, ...data },
			update: data,
		});
		return Response.json({ enabled });
	});
});
