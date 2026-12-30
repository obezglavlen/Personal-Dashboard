// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiDelete } from "@/lib/api-client";
import { useBulkDelete } from "./use-bulk-delete";

vi.mock("@/lib/api-client", () => ({ apiDelete: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe("useBulkDelete", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.spyOn(window, "confirm").mockReturnValue(true);
	});

	it("removes successful IDs, retains failures, and refreshes once", async () => {
		vi.mocked(apiDelete).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Cannot delete"));
		const refresh = vi.fn().mockResolvedValue(undefined);
		const { result } = renderHook(() => {
			const [selected, setSelected] = useState(new Set(["a", "b", "hidden"]));
			return { selected, ...useBulkDelete("/api/expenses", "expenses", refresh, setSelected) };
		});
		await act(async () => result.current.removeSelected(["a", "b"]));
		expect(apiDelete).toHaveBeenCalledTimes(2);
		expect(apiDelete).toHaveBeenCalledWith("/api/expenses/a");
		expect(result.current.selected).toEqual(new Set(["b", "hidden"]));
		expect(refresh).toHaveBeenCalledTimes(1);
		expect(toast.error).toHaveBeenCalledWith("Could not delete 1 of 2 selected expenses: Cannot delete");
	});

	it("does nothing when confirmation is declined", async () => {
		vi.mocked(window.confirm).mockReturnValue(false);
		const refresh = vi.fn();
		const { result } = renderHook(() => {
			const [, setSelected] = useState(new Set<string>());
			return useBulkDelete("/api/income", "income records", refresh, setSelected);
		});
		await act(async () => result.current.removeSelected(["a"]));
		expect(apiDelete).not.toHaveBeenCalled();
		expect(refresh).not.toHaveBeenCalled();
	});
});
