"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { apiDelete } from "@/lib/api-client";

export function useBulkDelete(
	path: string,
	label: string,
	refresh: () => Promise<unknown>,
	setSelected: Dispatch<SetStateAction<Set<string>>>,
	confirmationNote = "",
) {
	const [deletingSelected, setDeletingSelected] = useState(false);

	async function removeSelected(ids: string[]) {
		if (ids.length === 0 || !window.confirm(`Delete ${ids.length} selected ${label}?${confirmationNote}`)) return;
		setDeletingSelected(true);
		const deleted: string[] = [];
		const errors: string[] = [];
		for (const id of ids) {
			try {
				await apiDelete(`${path}/${encodeURIComponent(id)}`);
				deleted.push(id);
			} catch (err) {
				errors.push(err instanceof Error ? err.message : "Unknown error");
			}
		}
		setSelected((prev) => {
			const next = new Set(prev);
			deleted.forEach((id) => next.delete(id));
			return next;
		});
		try {
			await refresh();
		} catch {
			toast.error("Could not refresh the list. Please reload the page.");
		}
		setDeletingSelected(false);
		if (errors.length) {
			toast.error(`Could not delete ${errors.length} of ${ids.length} selected ${label}: ${[...new Set(errors)].join("; ")}`);
		} else {
			toast.success(`Deleted ${deleted.length} ${label}.`);
		}
	}

	return { deletingSelected, removeSelected };
}
