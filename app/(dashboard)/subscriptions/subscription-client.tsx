"use client";

import { TagChips } from "@/components/ui/tag-chips";
import { Plus, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { renewalsDue } from "@/lib/recurring-dates";
import { apiPost } from "@/lib/api-client";
import { PostingPreview } from "@/components/shared/posting-preview";
import { AccountSelect } from "@/components/shared/account-select";
import { CardActions } from "@/components/shared/card-actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { CURRENCIES, currencyLabel } from "@/lib/currencies";
import { convertToBase, formatMoney, displayTotal } from "@/lib/format";
import { useAllTags } from "@/lib/hooks/use-all-tags";
import { useCurrency } from "@/lib/hooks/use-currency";
import { useRates } from "@/lib/hooks/use-rates";
import { useResource } from "@/lib/hooks/use-resource";

export type Subscription = {
	id: string;
	name: string;
	price: number;
	period: "monthly" | "annual";
	startDate: string;
	tags: string[];
	currency: string;
	autoExpense: boolean;
	accountId: string | null;
	createdAt: string;
	lastPostedAt: string | null;
};

type Form = {
	name: string;
	price: string;
	period: "monthly" | "annual";
	startDate: string;
	tags: string[];
	currency: string;
	autoExpense: boolean;
	accountId: string | null;
};

const EMPTY: Form = {
	name: "",
	price: "",
	period: "monthly",
	startDate: new Date().toISOString().slice(0, 10),
	tags: [],
	currency: "USD",
	autoExpense: false,
	accountId: null,
};

type SortKey = "cost-desc" | "cost-asc" | "name-asc" | "date-desc";
type ViewMode = "daily" | "monthly" | "quarterly" | "annual";

function perMonth(s: Subscription): number {
	return s.period === "annual" ? s.price / 12 : s.price;
}

function convert(perMonthPrice: number, mode: ViewMode): number {
	switch (mode) {
		case "daily":
			return perMonthPrice / 30;
		case "monthly":
			return perMonthPrice;
		case "quarterly":
			return perMonthPrice * 3;
		case "annual":
			return perMonthPrice * 12;
	}
}

function cumulativeSpend(s: Subscription, asOf: Date): number {
	return renewalsDue(s.startDate, s.period, null, asOf).length * s.price;
}

function viewLabel(mode: ViewMode): string {
	switch (mode) {
		case "daily":
			return "day";
		case "monthly":
			return "month";
		case "quarterly":
			return "quarter";
		case "annual":
			return "year";
	}
}

export function SubscriptionClient() {
	const {
		error,
		items: subs,
		isLoading,
		create,
		update,
		remove,
		mutate,
	} = useResource<Subscription>("/api/subscriptions");
	const { currency } = useCurrency();
	const { rates } = useRates(currency);
	const [open, setOpen] = useState(false);
	const [posting, setPosting] = useState(false);
	const [preview, setPreview] = useState<Subscription | null>(null);
	const [form, setForm] = useState<Form>(EMPTY);
	const [editId, setEditId] = useState<string | null>(null);

	const autoCount = (subs ?? []).filter((s) => s.autoExpense).length;

	// Shared tag catalog (universal across all money modals).
	const tagSuggestions = useAllTags();

	function openCreate() {
		setEditId(null);
		setForm({ ...EMPTY, currency });
		setOpen(true);
	}

	function openEdit(s: Subscription) {
		setEditId(s.id);
		setForm({
			name: s.name,
			price: String(s.price),
			period: s.period,
			startDate: s.startDate.slice(0, 10),
			tags: s.tags,
			currency: s.currency,
			autoExpense: s.autoExpense,
			accountId: s.accountId,
		});
		setOpen(true);
	}

	useEffect(() => {
		const url = new URL(window.location.href);
		const id = url.searchParams.get("id");
		const selected = subs.find((row) => row.id === id);
		if (selected) {
			openEdit(selected);
			url.searchParams.delete("id");
			window.history.replaceState(null, "", url);
		}
	}, [subs]);
	async function toggleAuto(s: Subscription) {
		try {
			if (!s.autoExpense) {
				setPreview(s);
				return;
			}
			await update(s.id, { autoExpense: false });
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Failed to update subscription");
		}
	}

	async function postDue() {
		setPosting(true);
		try {
			const r = await apiPost<{ posted: number; failed: { name: string; message: string }[] }>(
				"/api/subscriptions/post-due",
				{},
			);
			await mutate();
			if (r.failed.length)
				toast.error(
					`Posted ${r.posted}. ${r.failed.map((f) => f.name + " · " + f.message).join("; ")}`,
				);
			else
				toast.success(
					r.posted > 0
						? `Posted ${r.posted} renewal${r.posted === 1 ? "" : "s"} to Expenses`
						: "No renewals due",
				);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Failed to post renewals");
		} finally {
			setPosting(false);
		}
	}
	const [sort, setSort] = useState<SortKey>("cost-desc");
	const [view, setView] = useState<ViewMode>("monthly");
	const [asOf, setAsOf] = useState<string>(new Date().toISOString().slice(0, 10));

	async function onSubmit(e: React.FormEvent) {
		e.preventDefault();
		const body = {
			...form,
			price: Number(form.price),
			accountId: form.accountId,
		};
		try {
			if (editId) await update(editId, body);
			else await create(body);
			toast.success(editId ? "Subscription updated" : "Subscription added");
			setForm(EMPTY);
			setEditId(null);
			setOpen(false);
		} catch (err) {
			toast.error(editId ? "Failed to update subscription" : "Failed to add subscription", {
				description: err instanceof Error ? err.message : undefined,
			});
		}
	}

	async function deleteSub(id: string) {
		try {
			await remove(id);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Failed to delete subscription");
		}
	}

	const sorted = useMemo(() => {
		if (!subs) return [];
		return [...subs].sort((a, b) => {
			switch (sort) {
				case "name-asc":
					return a.name.localeCompare(b.name);
				case "cost-asc":
					return (
						convertToBase(a.price, a.currency, currency, rates) -
						convertToBase(b.price, b.currency, currency, rates)
					);
				case "date-desc":
					return b.createdAt.localeCompare(a.createdAt);
				case "cost-desc":
				default:
					return (
						convertToBase(b.price, b.currency, currency, rates) -
						convertToBase(a.price, a.currency, currency, rates)
					);
			}
		});
	}, [subs, sort, currency, rates]);

	const monthly = sorted.filter((s) => s.period === "monthly");
	const annual = sorted.filter((s) => s.period === "annual");

	// Convert each subscription's amount from its own currency into the global
	// currency before summing, so mixed-currency totals are correct.
	const toBase = (amount: number, from: string) => convertToBase(amount, from, currency, rates);
	const totalMonthly = sorted.reduce((sum, s) => sum + toBase(perMonth(s), s.currency), 0);
	const totalAtView = convert(totalMonthly, view);
	const asOfDate = new Date(asOf);
	const cumulative = sorted.reduce(
		(sum, s) => sum + toBase(cumulativeSpend(s, asOfDate), s.currency),
		0,
	);
	const isFuture = asOfDate.getTime() > Date.now();

	if (!subs) return null;

	if (error) return <p role="alert">Could not load subscriptions.</p>;
	if (isLoading) return <p>Loading subscriptions…</p>;
	return (
		<div className="space-y-4 sm:space-y-6">
			{preview && (
				<PostingPreview
					schedule={preview}
					close={() => setPreview(null)}
					enable={async (postingChoice) => {
						await update(preview.id, { autoExpense: true, postingChoice });
					}}
				/>
			)}
			<div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
				<div className="flex flex-col gap-1">
					<h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Subscriptions</h1>
					<p className="text-sm text-muted-foreground">
						Track recurring expenses and see past or projected spend.
					</p>
				</div>
				<div className="flex flex-col gap-2 sm:shrink-0 sm:flex-row">
					{autoCount > 0 && (
						<Button
							variant="outline"
							onClick={postDue}
							disabled={posting}
							className="w-full sm:w-auto"
						>
							<RefreshCw className={`h-4 w-4 ${posting ? "animate-spin" : ""}`} />
							{posting ? "Posting…" : "Post due now"}
						</Button>
					)}
					<Button className="w-full sm:w-auto" onClick={openCreate}>
						<Plus className="h-4 w-4" /> Add Subscription
					</Button>
				</div>
			</div>
				<Dialog
					open={open}
					onOpenChange={(v) => {
						setOpen(v);
						if (!v) setEditId(null);
					}}
				>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>{editId ? "Edit Subscription" : "New Subscription"}</DialogTitle>
							<DialogDescription>Track a recurring expense.</DialogDescription>
						</DialogHeader>
						<form onSubmit={onSubmit} className="space-y-4">
							<div className="space-y-2">
								<Label htmlFor="sub-name">Name</Label>
								<Input
									id="sub-name"
									required
									value={form.name}
									onChange={(e) => setForm({ ...form, name: e.target.value })}
								/>
							</div>
							<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
								<div className="space-y-2">
									<Label htmlFor="sub-price">Price</Label>
									<Input
										id="sub-price"
										type="number"
										step="0.01"
										min="0"
										required
										value={form.price}
										onChange={(e) => setForm({ ...form, price: e.target.value })}
									/>
								</div>
								<div className="space-y-2">
									<Label>Period</Label>
									<Select
										value={form.period}
										onValueChange={(v) => setForm({ ...form, period: v as Form["period"] })}
									>
										<SelectTrigger>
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
									<Label htmlFor="sub-currency">Currency</Label>
									<Select
										value={form.currency}
										onValueChange={(v) => setForm({ ...form, currency: v })}
									>
										<SelectTrigger id="sub-currency">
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
								<div className="space-y-2">
									<Label htmlFor="sub-start">Start Date</Label>
									<Input
										id="sub-start"
										type="date"
										value={form.startDate}
										onChange={(e) => setForm({ ...form, startDate: e.target.value })}
									/>
								</div>
							</div>
							<div className="space-y-2">
								<Label htmlFor="sub-tags">Tags</Label>
								<TagInput
									id="sub-tags"
									value={form.tags}
									onChange={(next) => setForm({ ...form, tags: next })}
									suggestions={tagSuggestions}
									placeholder="e.g. entertainment"
								/>
							</div>
							<div className="space-y-2">
								<Label htmlFor="sub-account">Account (optional)</Label>
								<AccountSelect
									id="sub-account"
									value={form.accountId}
									onChange={(accountId) => setForm({ ...form, accountId })}
									allowDefault={!editId}
								/>
								<p className="text-xs text-muted-foreground">Used when auto-posting renewals.</p>
							</div>
							<DialogFooter>
								<DialogClose asChild>
									<Button type="button" variant="outline">
										Cancel
									</Button>
								</DialogClose>
								<Button type="submit">Save</Button>
							</DialogFooter>
						</form>
					</DialogContent>
				</Dialog>

			{/* Totals */}
			<Card>
				<CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-4 sm:pt-6">
					<div>
						<p className="text-xs text-muted-foreground sm:text-sm">Total per {viewLabel(view)}</p>
						<p className="text-2xl font-semibold tracking-tight tabular-nums xl:text-3xl">
							{formatMoney(totalAtView, currency)}
						</p>
					</div>
					<div>
						<p className="text-xs text-muted-foreground sm:text-sm">
							{isFuture ? "Projected spend by" : "Spent as of"} {asOf}
						</p>
						<p className="text-2xl font-semibold tracking-tight tabular-nums xl:text-3xl">
							{displayTotal(
								cumulative,
								currency,
								sorted.map((s) => ({ amount: cumulativeSpend(s, asOfDate), currency: s.currency })),
							)}
						</p>
					</div>
					<p className="text-xs text-muted-foreground sm:text-sm">
						Monthly equivalent:{" "}
						{displayTotal(
							totalMonthly,
							currency,
							sorted.map((s) => ({ amount: perMonth(s), currency: s.currency })),
						)}
					</p>
				</CardContent>
			</Card>

			{/* Filter line */}
			<Card>
				<CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:flex-wrap sm:items-end sm:gap-4 sm:pt-6">
					<div className="space-y-2">
						<Label htmlFor="sub-sort">Sort by</Label>
						<Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
							<SelectTrigger id="sub-sort" className="w-full sm:w-48">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="cost-desc">Cost (high → low)</SelectItem>
								<SelectItem value="cost-asc">Cost (low → high)</SelectItem>
								<SelectItem value="name-asc">Name (A → Z)</SelectItem>
								<SelectItem value="date-desc">Newest first</SelectItem>
							</SelectContent>
						</Select>
					</div>
					<div className="space-y-2">
						<Label htmlFor="sub-view">View as</Label>
						<Select value={view} onValueChange={(v) => setView(v as ViewMode)}>
							<SelectTrigger id="sub-view" className="w-full sm:w-48">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="daily">Per day</SelectItem>
								<SelectItem value="monthly">Per month</SelectItem>
								<SelectItem value="quarterly">Per quarter</SelectItem>
								<SelectItem value="annual">Per year</SelectItem>
							</SelectContent>
						</Select>
					</div>
					<div className="space-y-2">
						<Label htmlFor="sub-asof">As of date</Label>
						<Input
							id="sub-asof"
							type="date"
							value={asOf}
							onChange={(e) => setAsOf(e.target.value)}
							className="w-full sm:w-48"
						/>
					</div>
				</CardContent>
			</Card>

			{/* Grouped lists */}
			<div className="grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2">
				<Group
					title={`Monthly (${monthly.length})`}
					items={monthly}
					view={view}
					onDelete={deleteSub}
					onToggleAuto={toggleAuto}
					onEdit={openEdit}
					baseCurrency={currency}
					rates={rates}
				/>
				<Group
					title={`Annual (${annual.length})`}
					items={annual}
					view={view}
					onDelete={deleteSub}
					onToggleAuto={toggleAuto}
					onEdit={openEdit}
					baseCurrency={currency}
					rates={rates}
				/>
			</div>
		</div>
	);
}

function Group({
	title,
	items,
	view,
	onDelete,
	onToggleAuto,
	onEdit,
	baseCurrency,
	rates,
}: {
	title: string;
	items: Subscription[];
	view: ViewMode;
	onDelete: (id: string) => void;
	onToggleAuto: (s: Subscription) => void;
	onEdit: (s: Subscription) => void;
	baseCurrency: string;
	rates: Record<string, number>;
}) {
	if (items.length === 0) {
		return (
			<div>
				<h2 className="mb-3 font-semibold">{title}</h2>
				<p className="text-sm text-muted-foreground">None.</p>
			</div>
		);
	}
	return (
		<div>
			<h2 className="mb-3 font-semibold">{title}</h2>
			<div className="space-y-2">
				{items.map((s) => (
					<Card key={s.id}>
						<CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-2">
							<CardTitle className="min-w-0 text-sm">{s.name}</CardTitle>
							<CardActions
								auto={s.autoExpense}
								onEdit={() => onEdit(s)}
								onToggleAuto={() => onToggleAuto(s)}
								onDelete={() => onDelete(s.id)}
								editLabel="Edit subscription"
								deleteLabel="Delete subscription"
								autoOnTitle="Auto-posting renewals to Expenses"
								autoOffTitle="Auto-post off"
							/>
						</CardHeader>
						<CardContent className="pt-0">
							<p className="text-xs text-muted-foreground">
								{formatMoney(s.price, s.currency)} / {s.period}
								{" · "}
								<span className="font-medium">
									{formatMoney(convert(perMonth(s), view), s.currency)} / {viewLabel(view)}
								</span>
							</p>
							{s.tags.length > 0 && (
								<div className="mt-2">
									<TagChips tags={s.tags} />
								</div>
							)}
							{s.currency !== baseCurrency && (
								<p className="text-xs text-muted-foreground">
									≈{" "}
									{formatMoney(
										convertToBase(convert(perMonth(s), view), s.currency, baseCurrency, rates),
										baseCurrency,
									)}{" "}
									/ {viewLabel(view)}
								</p>
							)}
						</CardContent>
					</Card>
				))}
			</div>
		</div>
	);
}
