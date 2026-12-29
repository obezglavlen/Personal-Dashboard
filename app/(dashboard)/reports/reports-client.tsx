"use client";

import { useCallback, useMemo, useState } from "react";
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { convertToBase, formatMoney, originalTotals } from "@/lib/format";
import { useCurrency } from "@/lib/hooks/use-currency";
import { useHistoricalRates } from "@/lib/hooks/use-historical-rates";
import { useResource } from "@/lib/hooks/use-resource";
import {
	customRange,
	isInRange,
	presetRange,
	RANGE_PRESETS,
	type RangeKey,
} from "@/lib/reports/range";
import { IncomeExpenseChart } from "../income-expense-chart";
import type { Subscription } from "../subscriptions/subscription-client";
import { TotalNetChart } from "../total-net-chart";

type TaxRecord = {
	status: string;
	id: string;
	date: string;
	amount: number | null;
	currency: string | null;
};

type Income = {
	description: string | null;
	id: string;
	date: string;
	amount: number | null;
	currency: string | null;
};

type Expense = {
	name: string;
	id: string;
	amount: number;
	currency: string;
	date: string;
	tags: string[];
};

const CHART_COLORS = [
	"var(--chart-1)",
	"var(--chart-2)",
	"var(--chart-3)",
	"var(--chart-4)",
	"var(--chart-5)",
];

const TOOLTIP_STYLE = {
	background: "var(--popover)",
	color: "var(--popover-foreground)",
	border: "1px solid var(--border)",
	borderRadius: 8,
	fontSize: 12,
	padding: "8px 12px",
} as const;

/** Monthly-equivalent price of a subscription (annual amortized over 12). */
function perMonth(s: Subscription): number {
	return s.period === "annual" ? s.price / 12 : s.price;
}

export function ReportsClient() {
	const taxes = useResource<TaxRecord>("/api/tax-records");
	const records = taxes.items;
	const income = useResource<Income>("/api/income");
	const incomeItems = income.items;
	const spending = useResource<Expense>("/api/expenses");
	const expenses = spending.items;
	const subscriptions = useResource<Subscription>("/api/subscriptions");
	const subs = subscriptions.items;
	const { currency } = useCurrency();
	const { ratesForDate, hasSnapshots } = useHistoricalRates(currency);

	const [rangeKey, setRangeKey] = useState<RangeKey | "custom">("this-month");
	const [customFrom, setCustomFrom] = useState("");
	const [customTo, setCustomTo] = useState("");

	// Resolve the active range; a custom range falls back to this-month until
	// both dates are valid.
	const range = useMemo(() => {
		if (rangeKey === "custom") {
			// Incomplete/inverted custom dates → an empty range (start === end
			// matches nothing) so the shown figures agree with the "Custom (pick
			// dates)" label rather than silently displaying this-month totals.
			return (
				customRange(customFrom, customTo) ?? {
					start: new Date(0),
					end: new Date(0),
				}
			);
		}
		return presetRange(rangeKey);
	}, [rangeKey, customFrom, customTo]);

	const rangeLabel =
		rangeKey === "custom"
			? customRange(customFrom, customTo)
				? `${customFrom} → ${customTo}`
				: "Custom (pick dates)"
			: (RANGE_PRESETS.find((p) => p.key === rangeKey)?.label ?? "");

	// Convert an amount to the display currency at the rate for its own date, so
	// historical rows use then-current rates rather than today's.
	const toBase = useCallback(
		(amount: number, from: string, isoDate: string) =>
			convertToBase(amount, from, currency, ratesForDate(isoDate)),
		[currency, ratesForDate],
	);

	// Income / expense / net over the selected range, in the global currency.
	const today = new Date().toISOString().slice(0, 10);
	const inPeriod = useCallback(
		(r: { date: string }) => isInRange(r.date, range) && r.date.slice(0, 10) <= today,
		[range, today],
	);
	const summary = useMemo(() => {
		let income = 0;
		let expense = 0;
		for (const r of incomeItems) {
			if (r.amount == null || !inPeriod(r)) continue;
			income += toBase(r.amount, r.currency ?? currency, r.date);
		}
		for (const e of expenses) {
			if (inPeriod(e)) {
				expense += toBase(e.amount, e.currency, e.date);
			}
		}
		return { income, expense, net: income - expense };
	}, [incomeItems, expenses, toBase, currency, inPeriod]);

	// Expense total over the range, grouped by first tag (primary category).
	const byCategory = useMemo(() => {
		const map = new Map<string, number>();
		for (const e of expenses) {
			if (!inPeriod(e)) continue;
			const cat = e.tags.includes("taxes") ? "Taxes" : (e.tags[0] ?? "Untagged");
			map.set(cat, (map.get(cat) ?? 0) + toBase(e.amount, e.currency, e.date));
		}
		return [...map.entries()]
			.map(([name, value]) => ({ name, value }))
			.sort((a, b) => b.value - a.value);
	}, [expenses, toBase, inPeriod]);

	// Subscription monthly cost grouped by category.
	const subsByCategory = useMemo(() => {
		const map = new Map<string, number>();
		// Subscriptions are an ongoing monthly cost — value them at today's rate.
		const todayIso = new Date().toISOString();
		for (const s of subs) {
			const cat = s.tags[0]?.trim() || "Uncategorized";
			map.set(cat, (map.get(cat) ?? 0) + toBase(perMonth(s), s.currency, todayIso));
		}
		return [...map.entries()]
			.map(([name, value]) => ({ name, value }))
			.sort((a, b) => b.value - a.value);
	}, [subs, toBase]);

	const resources = [income, spending, subscriptions, taxes];
	if (resources.some((r) => r.error)) return <p role="alert">Could not load reports.</p>;
	if (resources.some((r) => r.isLoading)) return <p>Loading reports…</p>;
	return (
		<div className="space-y-4 sm:space-y-6">
			<div className="flex flex-col gap-1">
				<h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Reports</h1>
				<p className="text-sm text-muted-foreground sm:text-base">
					{rangeLabel} · {currency}.{" "}
					{hasSnapshots
						? "Rates before the first snapshot are estimates."
						: "Historical amounts estimated at current rates."}
				</p>
			</div>

			{/* Range selector */}
			<div className="flex flex-wrap items-center gap-2">
				{RANGE_PRESETS.map((p) => (
					<Button
						key={p.key}
						variant={rangeKey === p.key ? "default" : "outline"}
						size="sm"
						onClick={() => setRangeKey(p.key)}
					>
						{p.label}
					</Button>
				))}
				<Button
					variant={rangeKey === "custom" ? "default" : "outline"}
					size="sm"
					onClick={() => setRangeKey("custom")}
				>
					Custom
				</Button>
				{rangeKey === "custom" && (
					<div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
						<Input
							type="date"
							value={customFrom}
							onChange={(e) => setCustomFrom(e.target.value)}
							className="w-full sm:w-auto"
							aria-label="From date"
						/>
						<span className="text-sm text-muted-foreground">→</span>
						<Input
							type="date"
							value={customTo}
							onChange={(e) => setCustomTo(e.target.value)}
							className="w-full sm:w-auto"
							aria-label="To date"
						/>
					</div>
				)}
			</div>

			<div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
				<SummaryCard label="Income" value={summary.income} currency={currency} />
				<SummaryCard label="Expense" value={summary.expense} currency={currency} />
				<SummaryCard
					label="Net"
					value={summary.net}
					currency={currency}
					tone={summary.net >= 0 ? "positive" : "negative"}
				/>
			</div>

			{!Number.isFinite(summary.net) && (
				<div className="text-sm">
					<p>Income · {originalTotals(incomeItems.filter(inPeriod))}</p>
					<p>Expenses · {originalTotals(expenses.filter(inPeriod))}</p>
				</div>
			)}
			<details className="rounded-lg border p-4">
				<summary className="cursor-pointer font-medium">Transactions in this period</summary>
				{[
					...incomeItems.map((r) => ({ ...r, label: r.description ?? "Income", type: "Income" })),
					...expenses.map((e) => ({ ...e, label: e.name, type: "Expense" })),
				]
					.filter(
						(r) =>
							r.amount != null &&
							isInRange(r.date, range) &&
							r.date.slice(0, 10) <= new Date().toISOString().slice(0, 10),
					)
					.sort((a, b) => b.date.localeCompare(a.date))
					.map((r) => (
						<div key={r.id} className="flex flex-wrap justify-between gap-2 border-t py-2">
							<span>
								<a
									className="underline"
									href={(r.type === "Income" ? "/income" : "/expenses") + "?id=" + r.id}
								>
									{r.date.slice(0, 10)} · {r.type} · {r.label}
								</a>
							</span>
							<span>
								{formatMoney(r.amount ?? 0, r.currency ?? currency)} ·{" "}
								{formatMoney(toBase(r.amount ?? 0, r.currency ?? currency, r.date), currency)}
							</span>
						</div>
					))}
			</details>
			<p className="text-sm text-muted-foreground">
				{records.filter((r) => r.status !== "paid" && isInRange(r.date, range)).length} tax
				estimates or records awaiting review ·{" "}
				<a className="underline" href="/taxes">
					Review taxes
				</a>
			</p>
			<IncomeExpenseChart range={range} />

			<TotalNetChart range={range} />

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
				<CategoryPie
					title="Expenses by category"
					description={`Grouped by primary tag · ${rangeLabel}`}
					data={byCategory}
					currency={currency}
				/>
				<CategoryPie
					title="Subscriptions by category"
					description="Monthly-equivalent cost"
					data={subsByCategory}
					currency={currency}
				/>
			</div>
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
			? "text-green-600 dark:text-green-500"
			: tone === "negative"
				? "text-destructive"
				: "";
	return (
		<Card>
			<CardContent className="pt-6">
				<p className="text-xs text-muted-foreground sm:text-sm">{label}</p>
				<p className={`text-2xl font-bold tabular-nums sm:text-3xl ${color}`}>
					{formatMoney(value, currency)}
				</p>
			</CardContent>
		</Card>
	);
}

function CategoryPie({
	title,
	description,
	data,
	currency,
}: {
	title: string;
	description: string;
	data: { name: string; value: number }[];
	currency: string;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{title}</CardTitle>
				<CardDescription>{description}</CardDescription>
			</CardHeader>
			<CardContent>
				{data.some((row) => !Number.isFinite(row.value)) ? (
					<p>Missing exchange rates</p>
				) : data.length === 0 ? (
					<p className="py-12 text-center text-sm text-muted-foreground">No data yet.</p>
				) : (
					<div className="h-72 w-full">
						<ResponsiveContainer width="100%" height="100%">
							<PieChart>
								<Pie
									data={data}
									dataKey="value"
									nameKey="name"
									cx="50%"
									cy="50%"
									outerRadius="80%"
									label={(e) => e.name}
									labelLine={false}
								>
									{data.map((entry, i) => (
										<Cell key={entry.name} fill={CHART_COLORS[i % CHART_COLORS.length]} />
									))}
								</Pie>
								<Tooltip
									formatter={(v) => formatMoney(Number(v), currency)}
									contentStyle={TOOLTIP_STYLE}
									itemStyle={{ color: "var(--popover-foreground)" }}
								/>
								<Legend wrapperStyle={{ fontSize: 12 }} />
							</PieChart>
						</ResponsiveContainer>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
