import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/monobank/[secret]/route";
import {
	POST as discover,
	PUT as save,
	GET as settings,
} from "@/app/api/monobank/route";
import { previewStatement, syncStatement } from "./monobank";

const db = vi.hoisted(() => {
	const receipts = new Set<string>();
	const account = { id: "card", userId: "owner", currency: "UAH" };
	const link = {
		userId: "owner",
		bankId: "bank",
		accountId: "card",
		enabled: true,
		startAt: new Date("2025-01-01"),
	};
	const tx = {
		user: { findFirst: async () => ({ id: "owner" }) },
		monobankLink: {
			findFirst: vi.fn(async (): Promise<typeof link | null> => link),
			findUnique: vi.fn(async () => link),
			upsert: vi.fn(),
			update: vi.fn(),
		},
		$queryRaw: vi.fn(),
		financialAccount: {
			findMany: async () => [{ id: "card", name: "Everyday" }],
			findUniqueOrThrow: async () => account,
			findFirstOrThrow: async () => account,
			findFirst: async () => account,
			update: vi.fn(),
		},
		tag: { findMany: async () => [], createMany: vi.fn() },
		expense: {
			create: vi.fn(({ data }) => ({ ...data, id: "expense" })),
			update: vi.fn(),
			updateMany: vi.fn(),
		},
		accountMovement: { create: vi.fn() },
		importedBundle: {
			findMany: async () => [...receipts].map((digest) => ({ digest })),
			findUnique: async ({
				where,
			}: {
				where: { userId_digest: { digest: string } };
			}) => receipts.has(where.userId_digest.digest),
			create: async ({ data }: { data: { digest: string } }) =>
				receipts.add(data.digest),
		},
	};
	return {
		...tx,
		$transaction: (work: (client: typeof tx) => unknown) => work(tx),
	};
});
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/api/session", () => ({ requireUserId: async () => "owner" }));

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

it("posts a settled purchase once across webhook retries and statement reconciliation", async () => {
	const secret = "a".repeat(64);
	vi.stubEnv("MONOBANK_WEBHOOK_SECRET", secret);
	const mapping = {
		bankId: "bank",
		accountId: "card",
		start: Date.parse("2025-01-01"),
	};
	vi.stubEnv("MONOBANK_TOKEN", "test");
	const ctx = { params: Promise.resolve({ secret }) };
	const purchase = {
		id: "p1",
		time: Date.parse("2025-01-01T22:30:00Z") / 1000,
		description: "Coffee",
		amount: -12550,
		hold: false,
		mcc: 5814,
	};
	const send = (statementItem: typeof purchase, account = "bank") =>
		POST(
			new Request("https://example.org", {
				method: "POST",
				body: JSON.stringify({
					type: "StatementItem",
					data: { account, statementItem },
				}),
			}),
			ctx,
		);
	expect((await GET(new Request("https://example.org"), ctx)).status).toBe(200);
	await send(purchase, "other");
	await send({ ...purchase, id: "transfer", mcc: 4829 });
	await send({ ...purchase, id: "refund", amount: 12550 });
	expect(db.expense.create).not.toHaveBeenCalled();
	vi.stubGlobal("fetch", async () => Response.json([purchase]));
	expect(await previewStatement(mapping)).toMatchObject({
		newExpenses: 1,
		totalUAH: 125.5,
	});
	expect(db.expense.create).not.toHaveBeenCalled();
	expect(db.accountMovement.create).not.toHaveBeenCalled();
	expect((await send({ ...purchase, hold: true })).status).toBe(200);
	expect(db.expense.update).toHaveBeenCalledWith(expect.objectContaining({
		data: expect.objectContaining({ monobankStatus: "pending" }),
	}));
	expect((await send(purchase)).status).toBe(200);
	expect(db.expense.updateMany).toHaveBeenCalledWith(expect.objectContaining({
		data: { monobankStatus: "paid" },
	}));
	expect((await send(purchase)).status).toBe(200);
	expect(await previewStatement(mapping)).toMatchObject({
		newExpenses: 0,
		totalUAH: 0,
	});
	expect(await syncStatement()).toEqual({ imported: 0, truncated: false });
	expect(db.expense.create).toHaveBeenCalledTimes(1);
	expect(db.expense.create).toHaveBeenCalledWith({
		data: expect.objectContaining({
			name: "Coffee",
			amount: 125.5,
			date: new Date("2025-01-02"),
			accountId: "card",
		}),
	});
	expect(db.accountMovement.create).toHaveBeenCalledTimes(1);
	expect(db.accountMovement.create).toHaveBeenCalledWith({
		data: expect.objectContaining({ delta: -125.5 }),
	});
});

it("blocks purchases when the integration is paused before the ledger lock is acquired", async () => {
	vi.stubEnv("MONOBANK_WEBHOOK_SECRET", "a".repeat(64));
	const link = await db.monobankLink.findUnique();
	db.monobankLink.findUnique.mockResolvedValueOnce({ ...link, enabled: false });
	const response = await POST(
		new Request("https://example.org", {
			method: "POST",
			body: JSON.stringify({
				type: "StatementItem",
				data: {
					account: "bank",
					statementItem: {
						id: "paused",
						time: Math.floor(Date.now() / 1000),
						description: "Coffee",
						amount: -100,
						hold: false,
						mcc: 5814,
					},
				},
			}),
		}),
		{ params: Promise.resolve({ secret: "a".repeat(64) }) },
	);
	expect(response.status).toBe(200);
	expect(db.expense.create).not.toHaveBeenCalledWith({
		data: expect.objectContaining({ amount: 1 }),
	});
});

it("pairs a masked card with a renamed account and stops scheduled imports when paused", async () => {
	vi.stubEnv("MONOBANK_TOKEN", "test");
	const request = (body?: object) =>
		new Request("https://example.org/api/monobank", {
			method: "POST",
			body: JSON.stringify(body),
		});
	const fetchBank = vi.fn(async () =>
		Response.json({
			accounts: [
				{
					id: "bank",
					currencyCode: 980,
					type: "white",
					maskedPan: ["123456******4321"],
				},
			],
		}),
	);
	vi.stubGlobal("fetch", fetchBank);
	const info = await (await settings(request(), undefined)).json();
	const { cards } = await (await discover(request(), undefined)).json();
	expect(cards[0].label).toBe("white · •••• 4321");
	const card = { ...cards[0], accountId: info.accounts[0].id };
	expect(
		(
			await save(
				request({ enabled: true, card: { ...card, bankId: "fake" } }),
				undefined,
			)
		).status,
	).toBe(400);
	expect((await save(request({ enabled: true, card }), undefined)).status).toBe(
		200,
	);
	expect(db.monobankLink.upsert).toHaveBeenCalledWith(
		expect.objectContaining({
			create: expect.objectContaining({
				bankId: "bank",
				accountId: "card",
				enabled: true,
			}),
		}),
	);
	expect((await save(request({ enabled: false }), undefined)).status).toBe(200);
	expect(db.monobankLink.update).toHaveBeenCalledWith({
		where: { userId: "owner" },
		data: { enabled: false },
	});
	db.monobankLink.findFirst.mockResolvedValueOnce(null);
	expect(await syncStatement()).toMatchObject({ enabled: false, imported: 0 });
	expect(fetchBank).toHaveBeenCalledTimes(1);
});
