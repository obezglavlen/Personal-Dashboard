"use client";

import { TaxPayment } from "./tax-payment";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useRates } from "@/lib/hooks/use-rates";
import { useBulkDelete } from "@/lib/hooks/use-bulk-delete";
import { useCurrency } from "@/lib/hooks/use-currency";
import { displayTotal, convertToBase, formatMoney } from "@/lib/format";
import { useResource } from "@/lib/hooks/use-resource";
import { CreateTaxRecordDialog, type TaxRecord } from "./create-tax-record-dialog";

type Mode = { kind: "create" } | { kind: "edit"; record: TaxRecord };

export function TaxClient() {
	const {
		error,
		isLoading,
		items: records,
		mutate,
		remove: removeRecord,
	} = useResource<TaxRecord>("/api/tax-records");
	const [payment, setPayment] = useState<TaxRecord | null>(null);
	const [reviewOnly, setReviewOnly] = useState(false);
	const [configFilter, setConfigFilter] = useState<string>("all");
	const [search, setSearch] = useState("");
	const [open, setOpen] = useState(false);
	const [mode, setMode] = useState<Mode>({ kind: "create" });
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const { deletingSelected, removeSelected } = useBulkDelete("/api/tax-records", "tax records", mutate, setSelected, " Linked payment expenses will remain.");
	const [pageSize, setPageSize] = useState(10);
	const [page, setPage] = useState(0);

	const filtered = useMemo(() => {
		if (!records) return [];
		return records.filter((r) => {
			if (reviewOnly && r.status !== "review") return false;
			if (configFilter !== "all" && r.taxConfigId !== configFilter) return false;
			if (search && !(r.description ?? "").toLowerCase().includes(search.toLowerCase())) {
				return false;
			}
			return true;
		});
	}, [records, configFilter, search, reviewOnly]);

	// Reset to first page when filters or page size change.
	useEffect(() => {
		setPage(0);
	}, [configFilter, search, pageSize]);

	const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
	const clampedPage = Math.min(page, totalPages - 1);
	const paged = filtered.slice(clampedPage * pageSize, clampedPage * pageSize + pageSize);

	const pageIds = paged.map((r) => r.id);
	const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
	const somePageSelected = pageIds.some((id) => selected.has(id));

	// Total + count are computed over filtered rows only, so records hidden
	// by a filter never sneak into the sum even if still selected.
	const selectedRecords = useMemo(
		() => filtered.filter((r) => selected.has(r.id)),
		[filtered, selected],
	);
	const { currency } = useCurrency();
	const { rates } = useRates(currency);
	const selectedTotal = useMemo(
		() =>
			selectedRecords.reduce(
				(sum, r) =>
					r.amount != null
						? sum + convertToBase(r.amount, r.currency ?? currency, currency, rates)
						: sum,
				0,
			),
		[selectedRecords, currency, rates],
	);

	function toggle(id: string) {
		setSelected((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}

	function togglePage() {
		setSelected((prev) => {
			const next = new Set(prev);
			if (allPageSelected) pageIds.forEach((id) => next.delete(id));
			else pageIds.forEach((id) => next.add(id));
			return next;
		});
	}

	function clearSelection() {
		setSelected(new Set());
	}

	async function remove(id: string) {
		try {
			await removeRecord(id);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Failed to delete record");
		}
	}

	function openCreate() {
		setMode({ kind: "create" });
		setOpen(true);
	}

	function openEdit(r: TaxRecord) {
		setMode({ kind: "edit", record: r });
		setOpen(true);
	}

	if (error) return <p role="alert">Could not load taxes.</p>;
	if (isLoading) return <p>Loading taxes…</p>;
	return (
		<div className="space-y-4 sm:space-y-6">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
				<div className="flex flex-col gap-1">
					<h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Taxes</h1>
					<p className="text-sm text-muted-foreground">
						Review estimates and link payments to expenses.
					</p>
				</div>
				<div className="sm:shrink-0">
					<Button onClick={openCreate} className="w-full sm:w-auto">
						<Plus className="h-4 w-4" /> Create
					</Button>
				</div>
			</div>

			<Card>
				<CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:flex-wrap sm:items-end sm:gap-4 sm:pt-6">
					<div className="space-y-2 sm:w-48">
						<Label htmlFor="tax-config-filter">Tax Type</Label>
						<TaxConfigFilterSelect value={configFilter} onChange={setConfigFilter} />
					</div>
					<div className="space-y-2 sm:flex-1 sm:min-w-48">
						<Label htmlFor="tax-search">Search</Label>
						<Input
							id="tax-search"
							placeholder="Description…"
							value={search}
							onChange={(e) => setSearch(e.target.value)}
							className="w-full"
						/>
					</div>
				</CardContent>
			</Card>

			<Button
				variant={reviewOnly ? "default" : "outline"}
				onClick={() => {
					setPage(0);
					setReviewOnly(!reviewOnly);
				}}
			>
				{reviewOnly
					? "Show all records"
					: `Review needed (${records.filter((r) => r.status === "review").length})`}
			</Button>
			{/* Selection total — appears only when ≥1 record selected */}
			{selectedRecords.length > 0 && (
				<Card className="animate-in fade-in-0 slide-in-from-top-[4px] border-primary/50 bg-primary/5">
					<CardContent className="flex flex-col gap-2 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
						<span className="text-sm font-medium">{selectedRecords.length} selected</span>
						<div className="flex flex-wrap items-center gap-2">
							<span className="text-base font-semibold tabular-nums">
								Total:{" "}
								{displayTotal(
									selectedTotal,
									currency,
									selectedRecords,
								)}
							</span>
							<Button
								variant="destructive"
								size="sm"
								onClick={() => removeSelected(selectedRecords.map((r) => r.id))}
								disabled={deletingSelected}
							>
								<Trash2 className="h-4 w-4" />
								{deletingSelected ? "Deleting…" : "Delete selected"}
							</Button>
							<Button variant="ghost" size="sm" onClick={clearSelection} disabled={deletingSelected}>
								Clear
							</Button>
						</div>
					</CardContent>
				</Card>
			)}

			{/* Desktop table */}
			<Card className="hidden md:block">
				<CardContent className="pt-4 sm:pt-6">
					<div className="overflow-x-auto">
						<table className="w-full text-sm [&_td]:pr-3 [&_td:last-child]:pr-0 [&_tbody_tr:hover]:bg-white/[0.025]">
							<thead className="text-left text-xs text-muted-foreground">
								<tr>
									<th className="w-8 pb-2">
										<Checkbox
											checked={allPageSelected}
											indeterminate={somePageSelected && !allPageSelected}
											onChange={togglePage}
											ariaLabel="Select all on page"
										/>
									</th>
									<th className="pb-2">Date</th>
									<th className="pb-2">Tax</th>
									<th className="pb-2 pr-3 text-right">Amount</th>
									<th className="pb-2 pl-4">Description</th>
									<th className="pb-2"></th>
								</tr>
							</thead>
							<tbody>
								{filtered.length === 0 && (
									<tr>
										<td colSpan={6} className="py-6 text-center text-muted-foreground">
											No records. Use the Create button above.
										</td>
									</tr>
								)}
								{paged.map((r) => (
									<tr key={r.id} className="border-t">
										<td className="py-2">
											<Checkbox
												checked={selected.has(r.id)}
												onChange={() => toggle(r.id)}
												ariaLabel="Select record"
											/>
										</td>
										<td className="whitespace-nowrap py-2">{r.date.slice(0, 7)}</td>
										<td className="py-2">
											{r.taxConfigName ?? "—"}
											<Button variant="link" className="block px-0 text-left" onClick={() => setPayment(r)}>
												{r.status === "paid"
													? "Paid"
													: r.status === "review"
														? "Review needed"
														: "Estimated"}
											</Button>
										</td>
										<td className="py-2 text-right font-medium whitespace-nowrap tabular-nums">
											{r.amount != null ? formatMoney(r.amount, r.currency ?? "USD") : "—"}
										</td>
										<td className="min-w-28 py-2 pl-4 text-muted-foreground">{r.description ?? ""}</td>
										<td className="py-2 text-right">
											<div className="flex justify-end gap-1">
												<Button
													variant="ghost"
													size="icon"
													onClick={() => openEdit(r)}
													aria-label="Edit"
												>
													<Pencil className="h-3 w-3" />
												</Button>
												<Button
													variant="ghost"
													size="icon"
													onClick={() => remove(r.id)}
													aria-label="Delete"
												>
													<Trash2 className="h-3 w-3" />
												</Button>
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					{filtered.length > 0 && (
						<Pagination
							page={clampedPage}
							totalPages={totalPages}
							total={filtered.length}
							pageSize={pageSize}
							onPageChange={setPage}
							onPageSizeChange={setPageSize}
						/>
					)}
				</CardContent>
			</Card>

			{/* Mobile card list — same data, stacked layout */}
			<div className="space-y-3 md:hidden">
				{filtered.length === 0 && (
					<Card>
						<CardContent className="py-8 text-center text-sm text-muted-foreground">
							No records. Use the Create button above.
						</CardContent>
					</Card>
				)}
				{paged.map((r) => (
					<Card key={r.id}>
						<CardContent className="space-y-2 pt-4">
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0 flex-1">
									<div className="flex flex-wrap items-center gap-2">
										<Checkbox
											checked={selected.has(r.id)}
											onChange={() => toggle(r.id)}
											ariaLabel="Select record"
										/>
										<span className="text-sm font-semibold">{r.date.slice(0, 7)}</span>
									</div>
									<p className="mt-1 text-sm text-muted-foreground">
										{r.taxConfigName ?? "—"}
										<Button variant="link" className="block px-0 text-left" onClick={() => setPayment(r)}>
											{r.status === "paid"
												? "Paid"
												: r.status === "review"
													? "Review needed"
													: "Estimated"}
										</Button>
									</p>
									{r.description && <p className="mt-1 text-sm">{r.description}</p>}
								</div>
								<div className="flex shrink-0 gap-1">
									<Button variant="ghost" size="icon" onClick={() => openEdit(r)} aria-label="Edit">
										<Pencil className="h-4 w-4" />
									</Button>
									<Button
										variant="ghost"
										size="icon"
										onClick={() => remove(r.id)}
										aria-label="Delete"
									>
										<Trash2 className="h-4 w-4" />
									</Button>
								</div>
							</div>
							{r.amount != null && (
								<p className="text-right text-base font-bold tabular-nums">
									{formatMoney(r.amount, r.currency ?? "USD")}
								</p>
							)}
						</CardContent>
					</Card>
				))}
				{filtered.length > 0 && (
					<Card>
						<CardContent className="py-3">
							<Pagination
								page={clampedPage}
								totalPages={totalPages}
								total={filtered.length}
								pageSize={pageSize}
								onPageChange={setPage}
								onPageSizeChange={setPageSize}
							/>
						</CardContent>
					</Card>
				)}
			</div>

			{payment && <TaxPayment tax={payment} close={() => setPayment(null)} refresh={mutate} />}
			<CreateTaxRecordDialog
				open={open}
				onOpenChange={setOpen}
				onSaved={mutate}
				mode={mode}
				onModeChange={setMode}
			/>
		</div>
	);
}

function TaxConfigFilterSelect({
	value,
	onChange,
}: {
	value: string;
	onChange: (v: string) => void;
}) {
	const { items: data } = useResource<{ id: string; name: string }>("/api/tax-configs");
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger id="tax-config-filter" className="w-full">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				<SelectItem value="all">All</SelectItem>
				{data?.map((c) => (
					<SelectItem key={c.id} value={c.id}>
						{c.name}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function Checkbox({
	checked,
	indeterminate,
	onChange,
	ariaLabel,
}: {
	checked: boolean;
	indeterminate?: boolean;
	onChange: () => void;
	ariaLabel: string;
}) {
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (ref.current) ref.current.indeterminate = !!indeterminate && !checked;
	}, [indeterminate, checked]);
	return (
		<input
			ref={ref}
			type="checkbox"
			checked={checked}
			onChange={onChange}
			aria-label={ariaLabel}
			className="h-4 w-4 cursor-pointer rounded border-input accent-primary"
		/>
	);
}

const PAGE_SIZES = [10, 25, 50, 100];

function Pagination({
	page,
	totalPages,
	total,
	pageSize,
	onPageChange,
	onPageSizeChange,
}: {
	page: number;
	totalPages: number;
	total: number;
	pageSize: number;
	onPageChange: (p: number) => void;
	onPageSizeChange: (s: number) => void;
}) {
	const from = total === 0 ? 0 : page * pageSize + 1;
	const to = Math.min(total, page * pageSize + pageSize);
	return (
		<div className="mt-4 flex flex-col gap-3 border-t pt-4 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
			<div className="flex items-center gap-2">
				<span className="text-muted-foreground">Per page</span>
				<Select value={String(pageSize)} onValueChange={(v) => onPageSizeChange(Number(v))}>
					<SelectTrigger className="w-20">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{PAGE_SIZES.map((s) => (
							<SelectItem key={s} value={String(s)}>
								{s}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<span className="text-muted-foreground tabular-nums">
					{from}–{to} of {total}
				</span>
				<div className="flex gap-1">
					<Button
						variant="outline"
						size="sm"
						onClick={() => onPageChange(page - 1)}
						disabled={page <= 0}
					>
						Prev
					</Button>
					<Button
						variant="outline"
						size="sm"
						onClick={() => onPageChange(page + 1)}
						disabled={page >= totalPages - 1}
					>
						Next
					</Button>
				</div>
			</div>
		</div>
	);
}
