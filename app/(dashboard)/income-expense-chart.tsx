"use client";

import { useMemo, useState } from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	Legend,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TagInput } from "@/components/ui/tag-input";
import { bucketKey, bucketLabel, projectForecast } from "@/lib/forecast";
import { convertToBase, formatMoney } from "@/lib/format";
import { useAllTags } from "@/lib/hooks/use-all-tags";
import { useChartMotion } from "@/lib/hooks/use-chart-motion";
import { useCurrency } from "@/lib/hooks/use-currency";
import { useHistoricalRates } from "@/lib/hooks/use-historical-rates";
import { useResource } from "@/lib/hooks/use-resource";
import type { Period } from "@/lib/recurring-dates";

type Income = {
	id: string;
	date: string;
	amount: number | null;
	currency: string | null;
};

type Expense = {
	id: string;
	amount: number;
	currency: string;
	date: string;
	tags: string[];
};

type Subscription = {
	tags: string[];
	id: string;
	price: number;
	period: Period;
	startDate: string;
	currency: string;
};

type Recurring = {
	tags: string[];
	id: string;
	amount: number;
	type: "income" | "expense";
	period: Period;
	startDate: string;
	endDate: string | null;
	currency: string;
};

type Bucket = {
	key: string;
	label: string;
	income: number | null;
	expense: number | null;
	incomeF: number | null;
	expenseF: number | null;
};

// Implicit tag applied to tax-type expense records in the dashboard filter.
const TAX_TAG = "taxes";
// Trailing months averaged to estimate future monthly tax in the forecast.
const TAX_LOOKBACK_MONTHS = 6;

// Day-unit periods bucket by day; month-unit periods bucket by month.
const PERIODS: { label: string; unit: "day" | "month"; count: number }[] = [
	{ label: "7D", unit: "day", count: 7 },
	{ label: "1M", unit: "day", count: 30 },
	{ label: "3M", unit: "month", count: 3 },
	{ label: "6M", unit: "month", count: 6 },
	{ label: "1Y", unit: "month", count: 12 },
	{ label: "2Y", unit: "month", count: 24 },
	{ label: "6Y", unit: "month", count: 72 },
];

import { chartWindow, isInRange, type DateRange } from "@/lib/reports/range";

export function IncomeExpenseChart({ range }: { range?: DateRange }) {
	const motion = useChartMotion();
	const incomeResource = useResource<Income>("/api/income");
	const income = incomeResource.items;
	const expensesResource = useResource<Expense>("/api/expenses");
	const expenses = expensesResource.items;
	const subsResource = useResource<Subscription>("/api/subscriptions");
	const subs = subsResource.items;
	const recurringResource = useResource<Recurring>("/api/recurring");
	const recurring = recurringResource.items;
	const { currency } = useCurrency();
	const { ratesForDate } = useHistoricalRates(currency);
	// Default to 1Y (index into PERIODS).
	const [periodIdx, setPeriodIdx] = useState(4);
	const period = useMemo(
		() => (range ? chartWindow(range) : PERIODS[periodIdx]),
		[range, periodIdx],
	);
	const [tagFilter, setTagFilter] = useState<string[]>([]);

	// Distinct tags across expenses, for the search-bar autocomplete. Tax
	// records have no tags of their own, so they carry an implicit TAX_TAG
	// ("taxes") that participates in filtering like any other.
	const catalog = useAllTags();
	const allTags = useMemo(() => {
		const set = new Set(catalog);
		if (expenses.some((e) => e.tags.includes(TAX_TAG))) {
			set.add(TAX_TAG);
		}
		return [...set];
	}, [catalog, expenses]);

	const data = useMemo<Bucket[]>(() => {
		// Build contiguous historical buckets ending at the current day/month so
		// empty periods still render as gaps rather than collapsing. Day-unit
		// periods bucket by calendar day; month-unit periods by month.
		const now = range ? chartWindow(range).now : new Date();
		const byDay = period.unit === "day";
		const multiYear = !byDay && period.count > 12;
		const buckets: Bucket[] = [];
		const index = new Map<string, number>();

		for (let i = period.count - 1; i >= 0; i--) {
			const d = byDay
				? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i))
				: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
			index.set(bucketKey(d, byDay), buckets.length);
			buckets.push({
				key: bucketKey(d, byDay),
				label: bucketLabel(d, byDay, multiYear),
				income: 0,
				expense: 0,
				incomeF: null,
				expenseF: null,
			});
		}

		const selected = new Set(tagFilter.map((t) => t.toLowerCase()));
		const toBase = (amount: number, from: string, iso: string) =>
			convertToBase(amount, from, currency, ratesForDate(iso));

		// Income is never tag-filtered.
		for (const r of income ?? []) {
			if (
				(range && !isInRange(r.date, range)) ||
				r.amount == null ||
				r.date.slice(0, 10) > now.toISOString().slice(0, 10)
			)
				continue;
			const slot = index.get(bucketKey(new Date(r.date), byDay));
			if (slot == null) continue;
			// Non-forecast buckets always start numeric, never null.
			buckets[slot].income! += toBase(r.amount, r.currency ?? currency, r.date);
		}

		// Standalone expenses, filtered by selected tags (any-match; none ⇒ all).
		for (const e of expenses ?? []) {
			if (
				(range && !isInRange(e.date, range)) ||
				e.date.slice(0, 10) > now.toISOString().slice(0, 10)
			)
				continue;
			if (selected.size > 0 && !e.tags.some((t) => selected.has(t.toLowerCase()))) {
				continue;
			}
			const slot = index.get(bucketKey(new Date(e.date), byDay));
			if (slot == null) continue;
			buckets[slot].expense! += toBase(e.amount, e.currency, e.date);
		}

		if (range) return buckets;
		const taxFrom = new Date(
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - TAX_LOOKBACK_MONTHS, 1),
		);
		const taxSum = expenses
			.filter(
				(e) => e.tags.includes(TAX_TAG) && new Date(e.date) >= taxFrom && new Date(e.date) <= now,
			)
			.reduce((sum, e) => sum + toBase(e.amount, e.currency, e.date), 0);
		const monthlyTaxAvg =
			selected.size && !selected.has(TAX_TAG) ? 0 : taxSum / TAX_LOOKBACK_MONTHS;
		const matches = (tags: string[]) =>
			!selected.size || tags.some((t) => selected.has(t.toLowerCase()));
		// Forward projection: index 0 is the current period's not-yet-recorded
		// remainder (stacked under the actual bar at the same x); the rest are
		// future estimate-only buckets.
		const [current, ...future] = projectForecast({
			now,
			unit: period.unit,
			multiYear,
			subscriptions: subs.filter((s) => matches([...s.tags, "subscription"])),
			recurring: recurring.filter((r) => r.type === "income" || matches([...r.tags, "recurring"])),
			monthlyTaxAvg,
			convert: toBase,
		});
		const lastActual = buckets[buckets.length - 1];
		if (lastActual && current) {
			// 0 ⇒ null so no empty estimate segment/tooltip on the current bar.
			lastActual.incomeF = current.income || null;
			lastActual.expenseF = current.expense || null;
		}
		for (const f of future) {
			buckets.push({
				key: f.key,
				label: f.label,
				income: null,
				expense: null,
				incomeF: f.income,
				expenseF: f.expense,
			});
		}

		return buckets;
	}, [income, expenses, subs, recurring, period, tagFilter, currency, ratesForDate, range]);

	const sources = [incomeResource, expensesResource, subsResource, recurringResource];
	if (sources.some((s) => s.error)) return <p role="alert">Could not load chart.</p>;
	if (sources.some((s) => s.isLoading)) return <p>Loading chart…</p>;
	if (data.some((b) => [b.income, b.expense, b.incomeF, b.expenseF].some(Number.isNaN)))
		return <p role="status">Chart unavailable · Missing exchange rates</p>;
	return (
		<Card>
			<CardHeader className="flex flex-col gap-3 space-y-0 xl:flex-row xl:items-center xl:justify-between">
				<div>
					<CardTitle>Income vs Expense</CardTitle>
					<CardDescription>
						{period.unit === "day" ? "Daily" : "Monthly"} totals over the selected period{" "}
						{range ? "" : `with an outlined ${period.unit === "day" ? "+14d" : "+3mo"} estimate`} (
						{currency})
					</CardDescription>
				</div>
				<div
					className="flex flex-wrap gap-1 xl:shrink-0"
					hidden={!!range}
					style={{ display: range ? "none" : undefined }}
				>
					{PERIODS.map((p, i) => (
						<Button
							key={p.label}
							variant={periodIdx === i ? "default" : "outline"}
							size="sm"
							onClick={() => setPeriodIdx(i)}
						>
							{p.label}
						</Button>
					))}
				</div>
			</CardHeader>
			<CardContent>
				<div className="mb-4">
					<TagInput
						ariaLabel="Filter expenses by tag"
						value={tagFilter}
						onChange={setTagFilter}
						suggestions={allTags}
						allowCreate={false}
						placeholder="Filter expenses by tag…"
					/>
				</div>
				<div className="h-72 w-full">
					<ResponsiveContainer width="100%" height="100%">
						<BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
							<CartesianGrid strokeDasharray="3 3" className="stroke-border" />
							<XAxis
								dataKey="label"
								tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
								interval="preserveStartEnd"
								minTickGap={16}
							/>
							<YAxis tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} width={56} />
							<Tooltip
								formatter={(v) => formatMoney(Number(v), currency)}
								cursor={{ fill: "var(--foreground)", fillOpacity: 0.06 }}
								contentStyle={{
									background: "var(--popover)",
									color: "var(--popover-foreground)",
									border: "1px solid var(--border)",
									borderRadius: 8,
									fontSize: 12,
									padding: "8px 12px",
									boxShadow: "0 4px 12px rgba(0,0,0,0.15), 0 2px 4px rgba(0,0,0,0.1)",
								}}
								labelStyle={{
									color: "var(--popover-foreground)",
									fontWeight: 600,
									marginBottom: 4,
								}}
								itemStyle={{ color: "var(--popover-foreground)", padding: 0 }}
							/>
							<Legend wrapperStyle={{ fontSize: 12 }} />
							{/* Estimate bars sit on top of the same per-type stack, so they
							    share the x of the recorded bar: the current partial period
							    shows the estimate stacked above the actual, and future
							    periods show the estimate alone. Outlined faint fill marks
							    them as estimates rather than recorded totals. */}
							<Bar {...motion} dataKey="income" name="Income" stackId="inc" fill="#22c55e" />
							<Bar
								{...motion}
								dataKey="incomeF"
								name="Income (est.)"
								stackId="inc"
								fill="#22c55e"
								fillOpacity={0.2}
								stroke="#22c55e"
								strokeWidth={1.5}
								strokeDasharray="4 2"
								radius={[2, 2, 0, 0]}
							/>
							<Bar {...motion} dataKey="expense" name="Expense" stackId="exp" fill="#ef4444" />
							<Bar
								{...motion}
								dataKey="expenseF"
								name="Expense (est.)"
								stackId="exp"
								fill="#ef4444"
								fillOpacity={0.2}
								stroke="#ef4444"
								strokeWidth={1.5}
								strokeDasharray="4 2"
								radius={[2, 2, 0, 0]}
							/>
						</BarChart>
					</ResponsiveContainer>
				</div>
			</CardContent>
		</Card>
	);
}
