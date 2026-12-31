"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AccountSelect } from "@/components/shared/account-select";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { TagInput } from "@/components/ui/tag-input";
import { Textarea } from "@/components/ui/textarea";
import { apiPatch, apiPost } from "@/lib/api-client";
import { CURRENCIES, currencyLabel } from "@/lib/currencies";
import { useCurrency } from "@/lib/hooks/use-currency";

export type Expense = {
	id: string;
	name: string;
	description: string | null;
	accountId: string | null;
	amount: number;
	currency: string;
	date: string;
	tags: string[];
	monobankStatus?: string | null;
	createdAt: string;
};

type Mode = { kind: "create" } | { kind: "edit"; record: Expense };

/** YYYY-MM-DD for a native date input, in local time. */
function toDateInput(d: Date): string {
	const off = d.getTimezoneOffset();
	return new Date(d.getTime() - off * 60_000).toISOString().slice(0, 10);
}

export function CreateExpenseDialog({
	open,
	onOpenChange,
	onSaved,
	mode,
	onModeChange,
	tagSuggestions,
}: {
	open: boolean;
	onOpenChange: (v: boolean) => void;
	onSaved: () => void;
	mode: Mode;
	onModeChange: (m: Mode) => void;
	tagSuggestions: string[];
}) {
	const { currency: globalCurrency } = useCurrency();

	const initial = useMemo(() => {
		if (mode.kind === "edit") {
			const r = mode.record;
			return {
				name: r.name,
				description: r.description ?? "",
				accountId: r.accountId,
				amount: String(r.amount),
				currency: r.currency,
				// Use the UTC calendar day as stored, matching the table display.
				date: r.date.slice(0, 10),
				tags: r.tags,
			};
		}
		return {
			name: "",
			description: "",
			accountId: null as string | null,
			amount: "",
			currency: globalCurrency,
			date: toDateInput(new Date()),
			tags: [] as string[],
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [mode]);

	const [name, setName] = useState(initial.name);
	const [description, setDescription] = useState(initial.description);
	const [accountId, setAccountId] = useState<string | null>(initial.accountId);
	const [amount, setAmount] = useState(initial.amount);
	const [currency, setCurrency] = useState(initial.currency);
	const [date, setDate] = useState(initial.date);
	const [tags, setTags] = useState<string[]>(initial.tags);

	useEffect(() => {
		if (!open) return;
		setName(initial.name);
		setDescription(initial.description);
		setAccountId(initial.accountId);
		setAmount(initial.amount);
		setCurrency(mode.kind === "edit" ? initial.currency : globalCurrency);
		setDate(initial.date);
		setTags(initial.tags);
	}, [open, initial, mode.kind, globalCurrency]);

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		const body = {
			name,
			description: description || null,
			accountId: accountId === "unlinked" ? null : accountId,
			skipAccount: accountId === "unlinked",
			amount: amount !== "" ? Number(amount) : 0,
			currency,
			// Store the picked calendar day at UTC midnight so the day the user
			// selected is exactly what the table renders (r.date.slice(0,10)),
			// with no local-timezone shift.
			date: new Date(`${date}T00:00:00.000Z`).toISOString(),
			tags,
		};
		try {
			if (mode.kind === "edit") {
				await apiPatch(`/api/expenses/${mode.record.id}`, body);
			} else {
				await apiPost("/api/expenses", body);
			}
			toast.success(mode.kind === "edit" ? "Expense updated" : "Expense created");
			onSaved();
			onModeChange({ kind: "create" });
			onOpenChange(false);
		} catch (err) {
			toast.error(mode.kind === "edit" ? "Failed to update expense" : "Failed to create expense", {
				description: err instanceof Error ? err.message : undefined,
			});
		}
	}

	const title = mode.kind === "edit" ? "Edit Expense" : "Create Expense";
	const submitLabel = mode.kind === "edit" ? "Save" : "Create";

	return (
		<Dialog
			open={open}
			onOpenChange={(v) => {
				onOpenChange(v);
				if (!v) onModeChange({ kind: "create" });
			}}
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>
						Record an expense with amount, date, and category tags.
					</DialogDescription>
				</DialogHeader>
				<form onSubmit={submit} className="space-y-4">
					<div className="space-y-2">
						<Label htmlFor="exp-name">Name</Label>
						<Input
							id="exp-name"
							required
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="e.g. Groceries"
						/>
					</div>

					<div className="space-y-2">
						<Label htmlFor="exp-desc">Description (optional)</Label>
						<Textarea
							id="exp-desc"
							rows={2}
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>

					<div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
						<div className="space-y-2 sm:col-span-2">
							<Label htmlFor="exp-amount">Amount</Label>
							<Input
								id="exp-amount"
								type="number"
								step="0.01"
								min="0"
								required
								value={amount}
								onChange={(e) => setAmount(e.target.value)}
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="exp-currency">Currency</Label>
							<Select value={currency} onValueChange={setCurrency}>
								<SelectTrigger id="exp-currency">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{CURRENCIES.map((c) => (
										<SelectItem key={c} value={c}>
											{currencyLabel(c)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					</div>

					<div className="space-y-2">
						<Label htmlFor="exp-date">Date</Label>
						<Input
							id="exp-date"
							type="date"
							required
							value={date}
							onChange={(e) => setDate(e.target.value)}
						/>
					</div>

					<div className="space-y-2">
						<Label htmlFor="exp-account">Account</Label>
						<AccountSelect
							id="exp-account"
							value={accountId}
							onChange={setAccountId}
							allowDefault={mode.kind === "create"}
							allowUnlinked
						/>
						<p className="text-xs text-muted-foreground">
							{mode.kind === "create"
								? "Leave on Default to use your default account."
								: "No account leaves this record unlinked."}
						</p>
					</div>

					<div className="space-y-2">
						<Label htmlFor="exp-tags">Tags</Label>
						<TagInput
							id="exp-tags"
							value={tags}
							onChange={setTags}
							suggestions={tagSuggestions}
							placeholder="food, entertainment, health…"
						/>
					</div>

					<DialogFooter>
						<DialogClose asChild>
							<Button type="button" variant="outline">
								Cancel
							</Button>
						</DialogClose>
						<Button type="submit">{submitLabel}</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
