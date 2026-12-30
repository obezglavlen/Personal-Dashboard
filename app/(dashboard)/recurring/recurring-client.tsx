"use client";

import { TagChips } from "@/components/ui/tag-chips";
import { ArrowDownCircle, ArrowUpCircle, Plus, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { apiPatch, apiPost } from "@/lib/api-client";
import { PostingPreview } from "@/components/shared/posting-preview";
import { AccountSelect } from "@/components/shared/account-select";
import { CardActions } from "@/components/shared/card-actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
	Dialog,
	DialogClose,
	DialogContent,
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
import { CURRENCIES, currencyLabel } from "@/lib/currencies";
import { convertToBase, formatMoney } from "@/lib/format";
import { useAllTags } from "@/lib/hooks/use-all-tags";
import { useCurrency } from "@/lib/hooks/use-currency";
import { useRates } from "@/lib/hooks/use-rates";
import { useResource } from "@/lib/hooks/use-resource";

type Recurring = {
	id: string;
	name: string;
	amount: number;
	type: "income" | "expense";
	period: "monthly" | "annual";
	startDate: string;
	endDate: string | null;
	currency: string;
	tags: string[];
	autoPost: boolean;
	accountId: string | null;
	lastPostedAt: string | null;
};

type Form = {
	name: string;
	type: "income" | "expense";
	amount: string;
	currency: string;
	period: "monthly" | "annual";
	startDate: string;
	endDate: string;
	tags: string[];
	autoPost: boolean;
	accountId: string | null;
};

const EMPTY: Form = {
	name: "",
	type: "expense",
	amount: "",
	currency: "USD",
	period: "monthly",
	startDate: new Date().toISOString().slice(0, 10),
	endDate: "",
	tags: [],
	autoPost: false,
	accountId: null,
};

/** Monthly-equivalent amount (annual amortized over 12). */
function perMonth(r: Recurring): number {
	return r.period === "annual" ? r.amount / 12 : r.amount;
}

export function RecurringClient() {
	const { error, items, isLoading, mutate, remove, update } =
		useResource<Recurring>("/api/recurring");
	const { currency } = useCurrency();
	const { rates } = useRates(currency);

	const [open, setOpen] = useState(false);
	const [edit, setEdit] = useState<Recurring | null>(null);
	const [posting, setPosting] = useState(false);
	const [preview, setPreview] = useState<Recurring | null>(null);

	const toBase = (amount: number, from: string) => convertToBase(amount, from, currency, rates);

	const totals = useMemo(() => {
		let income = 0;
		let expense = 0;
		for (const r of items) {
			const m = toBase(perMonth(r), r.currency);
			if (r.type === "income") income += m;
			else expense += m;
		}
		return { income, expense, net: income - expense };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [items, currency, rates]);

	async function postDue() {
		setPosting(true);
		try {
			const res = await apiPost<{ posted: number; failed: { name: string; message: string }[] }>(
				"/api/recurring/post-due",
				{},
			);
			if (res.failed.length)
				toast.error(
					`Posted ${res.posted}. ${res.failed.map((f) => f.name + " · " + f.message).join("; ")}`,
				);
			else
				toast.success(
					res.posted > 0
						? `Posted ${res.posted} due ${res.posted === 1 ? "entry" : "entries"}`
						: "Nothing due right now",
				);
			mutate();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : "Failed to post");
		} finally {
			setPosting(false);
		}
	}

	async function del(id: string) {
		try {
			await remove(id);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : "Failed to delete");
		}
	}

	useEffect(() => {
		const url = new URL(window.location.href);
		const id = url.searchParams.get("id");
		const selected = items.find((row) => row.id === id);
		if (selected) {
			setEdit(selected);
			setOpen(true);
			url.searchParams.delete("id");
			window.history.replaceState(null, "", url);
		}
	}, [items]);
	async function toggleAuto(r: Recurring) {
		try {
			if (!r.autoPost) {
				setPreview(r);
				return;
			}
			await update(r.id, { autoPost: false });
		} catch (e) {
			toast.error(e instanceof Error ? e.message : "Failed to update");
		}
	}

	if (error) return <p role="alert">Could not load recurring schedules.</p>;
	if (isLoading) return <p>Loading recurring…</p>;
	return (
		<div className="space-y-4 sm:space-y-6">
			{preview && (
				<PostingPreview
					schedule={preview}
					close={() => setPreview(null)}
					enable={async (postingChoice) => {
						await update(preview.id, { autoPost: true, postingChoice });
					}}
				/>
			)}
			<div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end md:justify-between">
				<div className="flex flex-col gap-1 md:flex-1 md:min-w-80">
					<h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Recurring</h1>
					<p className="text-sm text-muted-foreground">
						Recurring income and expenses. Auto-post turns each due charge into an expense (or
						income) automatically. Amounts in {currency}.
					</p>
				</div>
				<div className="flex flex-col gap-2 sm:flex-row">
					<Button
						variant="outline"
						onClick={postDue}
						disabled={posting}
						className="w-full sm:w-auto"
					>
						<RefreshCw className={`h-4 w-4 ${posting ? "animate-spin" : ""}`} /> Post due now
					</Button>
					<Button
						onClick={() => {
							setEdit(null);
							setOpen(true);
						}}
						className="w-full sm:w-auto"
					>
						<Plus className="h-4 w-4" /> Add recurring
					</Button>
				</div>
			</div>

			{/* Monthly-equivalent summary */}
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
				<SummaryCard
					label="Income / mo"
					value={totals.income}
					currency={currency}
					tone="positive"
				/>
				<SummaryCard
					label="Expense / mo"
					value={totals.expense}
					currency={currency}
					tone="negative"
				/>
				<SummaryCard
					label="Net / mo"
					value={totals.net}
					currency={currency}
					tone={totals.net >= 0 ? "positive" : "negative"}
				/>
			</div>

			{isLoading ? (
				<p className="text-sm text-muted-foreground">Loading…</p>
			) : items.length === 0 ? (
				<Card>
					<CardContent className="py-8 text-center text-sm text-muted-foreground">
						No recurring transactions yet.
					</CardContent>
				</Card>
			) : (
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
					{items.map((r) => (
						<Card key={r.id}>
							<CardContent className="flex items-start justify-between gap-2 pt-4 sm:pt-6">
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2">
										{r.type === "income" ? (
											<ArrowUpCircle className="h-4 w-4 shrink-0 text-green-400" />
										) : (
											<ArrowDownCircle className="h-4 w-4 shrink-0 text-destructive" />
										)}
										<p className="truncate text-sm font-semibold">{r.name}</p>
									</div>
									<p className="mt-1 text-xs capitalize text-muted-foreground">
										{r.period}
									</p>
									{r.tags.length > 0 && (
										<div className="mt-2">
											<TagChips tags={r.tags} />
										</div>
									)}
									<p className="mt-2 text-lg font-bold tabular-nums">
										{formatMoney(r.amount, r.currency)}
									</p>
									<p className="text-xs text-muted-foreground">
										{formatMoney(toBase(perMonth(r), r.currency), currency)} / mo
										{r.endDate ? ` · ends ${r.endDate.slice(0, 10)}` : ""}
									</p>
								</div>
								<CardActions
									auto={r.autoPost}
									onEdit={() => {
										setEdit(r);
										setOpen(true);
									}}
									onToggleAuto={() => toggleAuto(r)}
									onDelete={() => del(r.id)}
									autoOnTitle="Auto-posting due charges"
									autoOffTitle="Auto-post off"
								/>
							</CardContent>
						</Card>
					))}
				</div>
			)}

			<RecurringDialog
				open={open}
				onOpenChange={setOpen}
				edit={edit}
				globalCurrency={currency}
				onSaved={mutate}
			/>
		</div>
	);
}

function SummaryCard({
	label,
	value,
	currency,
	tone,
}: {
	label: string;
	value: number;
	currency: string;
	tone?: "positive" | "negative";
}) {
	const color =
		tone === "positive"
			? "text-green-400"
			: tone === "negative"
				? "text-destructive"
				: "";
	return (
		<Card>
			<CardContent className="pt-4 sm:pt-6">
				<p className="text-xs text-muted-foreground sm:text-sm">{label}</p>
				<p className={`text-2xl font-semibold tracking-tight tabular-nums xl:text-3xl ${color}`}>
					{formatMoney(value, currency)}
				</p>
			</CardContent>
		</Card>
	);
}

function RecurringDialog({
	open,
	onOpenChange,
	edit,
	globalCurrency,
	onSaved,
}: {
	open: boolean;
	onOpenChange: (v: boolean) => void;
	edit: Recurring | null;
	globalCurrency: string;
	onSaved: () => void;
}) {
	const [form, setForm] = useState<Form>(EMPTY);
	const tagSuggestions = useAllTags();

	useEffect(() => {
		if (!open) return;
		setForm(
			edit
				? {
						name: edit.name,
						type: edit.type,
						amount: String(edit.amount),
						currency: edit.currency,
						period: edit.period,
						startDate: edit.startDate.slice(0, 10),
						endDate: edit.endDate ? edit.endDate.slice(0, 10) : "",
						tags: edit.tags,
						autoPost: edit.autoPost,
						accountId: edit.accountId,
					}
				: { ...EMPTY, currency: globalCurrency },
		);
	}, [open, edit, globalCurrency]);

	function set<K extends keyof Form>(key: K, value: Form[K]) {
		setForm((f) => ({ ...f, [key]: value }));
	}

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		const body = {
			name: form.name,
			type: form.type,
			amount: form.amount,
			currency: form.currency,
			period: form.period,
			startDate: form.startDate,
			endDate: form.endDate || null,
			tags: form.tags,
			autoPost: form.autoPost,
			accountId: form.accountId,
		};
		try {
			if (edit) await apiPatch(`/api/recurring/${edit.id}`, body);
			else await apiPost("/api/recurring", body);
			toast.success(edit ? "Recurring updated" : "Recurring added");
			onSaved();
			onOpenChange(false);
		} catch (err) {
			toast.error("Failed to save", {
				description: err instanceof Error ? err.message : undefined,
			});
		}
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{edit ? "Edit recurring" : "Add recurring"}</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit} className="space-y-4">
					<div className="space-y-2">
						<Label htmlFor="rec-name">Name</Label>
						<Input
							id="rec-name"
							required
							value={form.name}
							onChange={(e) => set("name", e.target.value)}
							placeholder="e.g. Rent, Salary"
						/>
					</div>
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
						<div className="space-y-2">
							<Label htmlFor="rec-type">Type</Label>
							<Select value={form.type} onValueChange={(v) => set("type", v as Form["type"])}>
								<SelectTrigger id="rec-type">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="expense">Expense</SelectItem>
									<SelectItem value="income">Income</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<div className="space-y-2">
							<Label htmlFor="rec-period">Period</Label>
							<Select value={form.period} onValueChange={(v) => set("period", v as Form["period"])}>
								<SelectTrigger id="rec-period">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="monthly">Monthly</SelectItem>
									<SelectItem value="annual">Annual</SelectItem>
								</SelectContent>
							</Select>
						</div>
					</div>
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
						<div className="space-y-2">
							<Label htmlFor="rec-amount">Amount</Label>
							<Input
								id="rec-amount"
								type="number"
								step="0.01"
								min="0"
								required
								value={form.amount}
								onChange={(e) => set("amount", e.target.value)}
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="rec-currency">Currency</Label>
							<Select value={form.currency} onValueChange={(v) => set("currency", v)}>
								<SelectTrigger id="rec-currency">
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
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
						<div className="space-y-2">
							<Label htmlFor="rec-start">Start date</Label>
							<Input
								id="rec-start"
								type="date"
								required
								value={form.startDate}
								onChange={(e) => set("startDate", e.target.value)}
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="rec-end">End date (optional)</Label>
							<Input
								id="rec-end"
								type="date"
								value={form.endDate}
								onChange={(e) => set("endDate", e.target.value)}
							/>
						</div>
					</div>
					<div className="space-y-2">
						<Label htmlFor="rec-tags">Tags</Label>
						<TagInput
							id="rec-tags"
							value={form.tags}
							onChange={(tags) => set("tags", tags)}
							suggestions={tagSuggestions}
							placeholder="e.g. housing, salary…"
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor="rec-account">Account (optional)</Label>
						<AccountSelect
							id="rec-account"
							value={form.accountId}
							onChange={(accountId) => set("accountId", accountId)}
							allowDefault={!edit}
						/>
						<p className="text-xs text-muted-foreground">Applied when auto-posting.</p>
					</div>
					<DialogFooter>
						<DialogClose asChild>
							<Button type="button" variant="outline">
								Cancel
							</Button>
						</DialogClose>
						<Button type="submit">{edit ? "Save" : "Add"}</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
