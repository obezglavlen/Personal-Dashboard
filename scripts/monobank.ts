import { config as loadEnv } from "dotenv";

async function main() {
	loadEnv({ path: [".env.local", ".env"], quiet: true });
	const {
		bankRequest,
		bankAccounts,
		syncStatement,
		previewStatement,
		ownerEmail,
	} = await import("../lib/monobank");
	const { prisma } = await import("../lib/db");
	const command = process.argv[2];
	if (command === "preview") {
		const link = await prisma.monobankLink.findFirst({
			where: { user: { email: ownerEmail() } },
		});
		if (!link)
			throw new Error(
				"Missing account mapping. Connect a card in Settings first.",
			);
		console.log(
			await previewStatement({
				bankId: link.bankId,
				accountId: link.accountId,
				start: link.startAt.getTime(),
			}),
		);
		return;
	}
	if (command === "sync") {
		console.log(await syncStatement());
		return;
	}
	if (command !== "list" && command !== "register")
		throw new Error("Use list, preview, register or sync");
	const info = await bankAccounts();
	const { accounts } = info;
	if (command === "list") {
		console.table(
			accounts.map(({ id, maskedPan }) => ({
				id,
				cards: maskedPan?.join(", "),
			})),
		);
		console.table(
			await prisma.financialAccount
				.findMany({
					where: { currency: "UAH" },
					select: { id: true, name: true, user: { select: { email: true } } },
				})
				.then((rows) =>
					rows.map(({ id, name, user }) => ({ id, name, owner: user.email })),
				),
		);
		console.log("Existing webhook:", Boolean(info.webHookUrl));
		return;
	}
	const secret = process.env.MONOBANK_WEBHOOK_SECRET;
	const url = new URL(process.env.NEXTAUTH_URL ?? "");
	if (url.protocol !== "https:" || !secret || !/^[a-f0-9]{64}$/.test(secret))
		throw new Error(
			"Set an HTTPS NEXTAUTH_URL and a 64-character hex webhook secret",
		);
	const target = `${url.origin}/api/monobank/${secret}`;
	if (info.webHookUrl && info.webHookUrl !== target)
		throw new Error(
			"Another webhook is already registered. Check its usage before replacing it.",
		);
	await bankRequest("webhook", target);
	console.log("Webhook registered");
}

main().catch((error) => {
	console.error(
		error instanceof Error &&
			/^(Monobank returned HTTP|Another webhook|Missing |Choose |Set an HTTPS|Use list)/.test(
				error.message,
			)
			? error.message
			: "Check the monobank configuration, network and database.",
	);
	process.exitCode = 1;
});
