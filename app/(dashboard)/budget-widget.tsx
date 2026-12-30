"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { budgetProgress } from "@/lib/budget";
import { formatMoney } from "@/lib/format";
import { useCurrency } from "@/lib/hooks/use-currency";
import { useRates } from "@/lib/hooks/use-rates";
import { useResource } from "@/lib/hooks/use-resource";
import type { Expense } from "./expenses/create-expense-dialog";
import type { Budget } from "./budgets/create-budget-dialog";

/**
 * Compact dashboard widget: this month's progress for up to four budgets.
 * Client-side so it shares the same currency/rates conversion as the Budgets
 * page; the dashboard grid renders it as a slot.
 */
export function BudgetWidget() {
	const {
		error: budgetError,
		isLoading: loadingBudgets,
		items: budgets,
	} = useResource<Budget>("/api/budgets");
	const {
		error: expenseError,
		isLoading: loadingExpenses,
		items: expenses,
	} = useResource<Expense>("/api/expenses");
	const { currency } = useCurrency();
	const { rates } = useRates(currency);

	const rows = useMemo(
		() =>
			budgets
				.map((b) => ({
					budget: b,
					progress: budgetProgress(
						b,
						expenses.filter((e) => e.date.slice(0, 10) <= new Date().toISOString().slice(0, 10)),
						currency,
						rates,
					),
				}))
				.sort((a, b) => {
					const priority = (p: ReturnType<typeof budgetProgress>) =>
						p.status === "available" ? p.pct : Infinity;
					return priority(b.progress) - priority(a.progress);
				})
				.slice(0, 4),
		[budgets, expenses, currency, rates],
	);

	if (budgetError || expenseError) return <p role="alert">Could not load limits.</p>;
	if (loadingBudgets || loadingExpenses) return <p>Loading limits…</p>;
	return (
		<Card>
			<CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
				<div>
					<CardTitle>Limits</CardTitle>
					<CardDescription>This month&apos;s spending caps</CardDescription>
				</div>
				<Link
					href="/budgets"
					className="inline-flex shrink-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
				>
					View all <ArrowRight className="h-3 w-3" />
				</Link>
			</CardHeader>
			<CardContent>
				{rows.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						No limits yet.{" "}
						<Link href="/budgets" className="underline hover:text-foreground">
							Create one
						</Link>
						.
					</p>
				) : (
					<ul className="space-y-3">
						{rows.map(({ budget: b, progress }) => (
							<li key={b.id} className="space-y-1.5">
								<div className="flex items-center justify-between text-sm">
									<span className="truncate font-medium">{b.name}</span>
									{progress.status === "available" && (
										<span
											className={`tabular-nums ${progress.over ? "font-semibold text-destructive" : "text-muted-foreground"}`}
										>
											{formatMoney(progress.spent, currency)} /{" "}
											{formatMoney(progress.cap, currency)}
										</span>
									)}
								</div>
								{progress.status === "unavailable" ? (
									<p className="text-xs text-muted-foreground" role="status">
										Conversion unavailable: missing {progress.missingCurrencies.join(", ")} rate.
									</p>
								) : (
									<div className="h-2 w-full overflow-hidden rounded-full bg-muted">
										<div
											className={`h-full rounded-full transition-[width,background-color] duration-300 ease-out ${progress.over ? "bg-destructive" : "bg-primary"}`}
											style={{ width: `${Math.min(100, Math.max(0, progress.pct))}%` }}
										/>
									</div>
								)}
							</li>
						))}
					</ul>
				)}
			</CardContent>
		</Card>
	);
}
