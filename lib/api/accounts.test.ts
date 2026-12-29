import { beforeEach, describe, expect, it, vi } from "vitest";
import { route } from "./handler";

const mocks = vi.hoisted(() => ({
	updateMany: vi.fn(),
	create: vi.fn(),
	update: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
	prisma: {
		$queryRaw: vi.fn(),
		$transaction: vi.fn(async (work) => work((await import("@/lib/db")).prisma)),
		accountMovement: { create: vi.fn() },
		financialAccount: {
			findFirst: vi.fn(async () => row),
			updateMany: mocks.updateMany,
			create: mocks.create,
			update: mocks.update,
		},
	},
}));
vi.mock("./session", () => ({ requireUserId: vi.fn(async () => "user-a") }));

import { accountHandlers } from "./resources";

const row = {
	id: "acc-1",
	userId: "user-a",
	name: "Checking",
	type: "checking",
	balance: 100,
	currency: "USD",
	isDefault: true,
	createdAt: new Date("2026-01-01T00:00:00.000Z"),
	updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

const request = (body: unknown) =>
	new Request("http://localhost/api/accounts", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
const updateContext = { params: Promise.resolve({ id: "acc-1" }) };

beforeEach(() => {
	vi.clearAllMocks();
	mocks.updateMany.mockResolvedValue({ count: 1 });
	mocks.create.mockResolvedValue(row);
	mocks.update.mockResolvedValue(row);
});

describe("account default flag", () => {
	it("unsets the previous default when creating a new default", async () => {
		const response = await route(accountHandlers.create)(
			request({ name: "Checking", balance: 100, isDefault: true }),
			undefined,
		);

		expect(response.status).toBe(201);
		expect(mocks.updateMany).toHaveBeenCalledWith({
			where: { userId: "user-a", isDefault: true },
			data: { isDefault: false },
		});
		expect(mocks.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({ isDefault: true }),
			}),
		);
	});

	it("does not clear defaults for a non-default account", async () => {
		await route(accountHandlers.create)(request({ name: "Savings", balance: 10 }), undefined);

		expect(mocks.updateMany).not.toHaveBeenCalled();
	});

	it("unsets the old default when marking an account as default", async () => {
		const response = await route(accountHandlers.update)(
			request({ isDefault: true }),
			updateContext,
		);

		expect(response.status).toBe(200);
		expect(mocks.updateMany).toHaveBeenCalledWith({
			where: { userId: "user-a", isDefault: true },
			data: { isDefault: false },
		});
		expect(mocks.update).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { id: "acc-1", userId: "user-a" },
				data: { isDefault: true },
			}),
		);
	});
});
