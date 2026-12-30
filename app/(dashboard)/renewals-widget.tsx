"use client";

import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/format";
import { useResource } from "@/lib/hooks/use-resource";
import { daysUntil, nextRenewal, type Period } from "@/lib/recurring-dates";

type Schedule = {
	id: string;
	name: string;
	period: Period;
	startDate: string;
	endDate?: string | null;
	amount?: number;
	price?: number;
	currency: string;
	accountId: string | null;
	autoExpense?: boolean;
	autoPost?: boolean;
	type?: string;
	lastPostedAt: string | null;
};

const WINDOW_DAYS = 30;

function whenLabel(days: number): string {
	if (days === 0) return "today";
	if (days === 1) return "tomorrow";
	return `in ${days} days`;
}

export function RenewalsWidget() {
	const subscriptions = useResource<Schedule>("/api/subscriptions");
	const recurring = useResource<Schedule>("/api/recurring");
	const history = useResource<{ scheduleId: string; entryId: string; date: string }>(
		"/api/postings",
	);
	const accounts = useResource<{ id: string; name: string; isDefault: boolean }>("/api/accounts");
	const upcoming = useMemo(() => {
		const now = new Date();
		return [...subscriptions.items, ...recurring.items]
			.map((sub) => {
				const date = nextRenewal(sub.startDate, sub.period, now);
				const days = daysUntil(date, now);
				const account = accounts.items.find((a) =>
					sub.accountId ? a.id === sub.accountId : a.isDefault,
				);
				const path = sub.price === undefined ? "/recurring" : "/subscriptions";
				const posted = history.items.find(
					(r) => r.scheduleId === sub.id && r.date.slice(0, 10) === date.toISOString().slice(0, 10),
				);
				return { sub, date, days, account, path, posted };
			})
			.filter((r) => r.days <= WINDOW_DAYS && (!r.sub.endDate || r.date <= new Date(r.sub.endDate)))
			.sort((a, b) => a.days - b.days);
	}, [subscriptions.items, recurring.items, accounts.items, history.items]);
	if ([subscriptions, recurring, accounts, history].some((r) => r.error))
		return <p role="alert">Could not load payments.</p>;
	if ([subscriptions, recurring, accounts, history].some((r) => r.isLoading))
		return <p>Loading payments…</p>;
	return (
		<Card>
			<CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
				<div>
					<CardTitle>Upcoming payments</CardTitle>
					<CardDescription>Next {WINDOW_DAYS} days</CardDescription>
				</div>
				<div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
					<Link href="/subscriptions" className="whitespace-nowrap underline">
						Subscriptions
					</Link>
					<Link href="/recurring" className="whitespace-nowrap underline">
						Recurring
					</Link>
				</div>
			</CardHeader>
			<CardContent>
				{upcoming.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						No payments in the next {WINDOW_DAYS} days.
					</p>
				) : (
					<ul className="space-y-2">
						{upcoming.map((r) => (
							<li
								key={r.path + r.sub.id}
								className="flex items-center justify-between gap-3 rounded-md border border-border p-3"
							>
								<div className="flex min-w-0 items-center gap-3">
									<CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
									<div className="min-w-0">
										<p className="truncate text-sm font-medium">
											<Link href={r.path + "?id=" + r.sub.id} className="underline">
												{r.sub.name}
											</Link>
										</p>
										<p className="text-xs text-muted-foreground">
											{r.account?.name ?? "No account"} ·{" "}
											{r.posted ? (
												<Link
													className="underline"
													href={
														(r.sub.type === "income" ? "/income" : "/expenses") +
														"?id=" +
														r.posted.entryId
													}
												>
													Posted
												</Link>
											) : r.sub.autoExpense || r.sub.autoPost ? (
												"Auto-post"
											) : (
												"Manual"
											)}
										</p>
										<p className="text-xs text-muted-foreground">
											{r.date.toISOString().slice(0, 10)} · {whenLabel(r.days)}
										</p>
									</div>
								</div>
								<span className="max-w-[55%] text-right text-sm font-medium tabular-nums">
									{formatMoney(r.sub.price ?? r.sub.amount ?? 0, r.sub.currency)}
								</span>
							</li>
						))}
					</ul>
				)}
			</CardContent>
		</Card>
	);
}
