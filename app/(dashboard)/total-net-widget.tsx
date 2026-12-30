"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { convertToBase, formatMoney, displayTotal } from "@/lib/format";
import { useCurrency } from "@/lib/hooks/use-currency";
import { useRates } from "@/lib/hooks/use-rates";
import { useResource } from "@/lib/hooks/use-resource";

type Income = { date: string; id: string; amount: number | null; currency: string };

type Expense = { date: string; id: string; amount: number; currency: string };

/**
 * Dashboard widget: all-time total net = cumulative income − expenses, where
 * "expenses" is expenses including recorded tax payments (the same definition the
 * Reports "Total net" chart uses). Distinct from Net Worth, which sums current
 * account balances. Converted to the display currency at today's rate.
 */
export function TotalNetWidget() {
	const earnings = useResource<Income>("/api/income");
	const income = earnings.items;

	const spending = useResource<Expense>("/api/expenses");
	const expenses = spending.items;
	const { currency } = useCurrency();
	const { rates } = useRates(currency);

	const { totalIncome, totalExpense, net } = useMemo(() => {
		const today = new Date().toISOString().slice(0, 10);
		const totalIncome = income
			.filter((r) => r.date.slice(0, 10) <= today)
			.reduce((s, r) => s + convertToBase(r.amount ?? 0, r.currency, currency, rates), 0);
		const totalExpense = expenses
			.filter((r) => r.date.slice(0, 10) <= today)
			.reduce((s, e) => s + convertToBase(e.amount, e.currency, currency, rates), 0);
		return { totalIncome, totalExpense, net: totalIncome - totalExpense };
	}, [income, expenses, currency, rates]);

	if (earnings.error || spending.error) return <p role="alert">Could not load total net.</p>;
	if (earnings.isLoading || spending.isLoading) return <p>Loading total net…</p>;
	return (
		<Card>
			<CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
				<div>
					<CardTitle>Total Net</CardTitle>
					<CardDescription>Cumulative income minus expenses</CardDescription>
				</div>
				<Link
					href="/reports"
					className="inline-flex shrink-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
				>
					View report <ArrowRight className="h-3 w-3" />
				</Link>
			</CardHeader>
			<CardContent className="space-y-4">
				<p className={`text-2xl font-semibold tracking-tight tabular-nums xl:text-3xl ${net < 0 ? "text-destructive" : ""}`}>
					{formatMoney(net, currency)}
				</p>
				<dl className="grid grid-cols-2 gap-3">
					<div className="rounded-md border border-border p-3">
						<dt className="text-xs text-muted-foreground">Income</dt>
						<dd className="text-sm font-medium tabular-nums text-green-400">
							{displayTotal(
								totalIncome,
								currency,
								income.filter((r) => r.date.slice(0, 10) <= new Date().toISOString().slice(0, 10)),
							)}
						</dd>
					</div>
					<div className="rounded-md border border-border p-3">
						<dt className="text-xs text-muted-foreground">Expenses</dt>
						<dd className="text-sm font-medium tabular-nums text-destructive">
							{displayTotal(
								totalExpense,
								currency,
								expenses.filter(
									(r) => r.date.slice(0, 10) <= new Date().toISOString().slice(0, 10),
								),
							)}
						</dd>
					</div>
				</dl>
			</CardContent>
		</Card>
	);
}
