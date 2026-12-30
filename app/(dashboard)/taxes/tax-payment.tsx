"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AccountSelect } from "@/components/shared/account-select";
import { useResource } from "@/lib/hooks/use-resource";
import { apiPost } from "@/lib/api-client";
import { formatMoney } from "@/lib/format";
import type { TaxRecord } from "./create-tax-record-dialog";
import type { Expense } from "../expenses/create-expense-dialog";

export function TaxPayment({
	tax,
	close,
	refresh,
}: {
	tax: TaxRecord;
	close: () => void;
	refresh: () => void;
}) {
	const [accountId, setAccountId] = useState<string | null>(null);
	const [expenseId, setExpenseId] = useState("");
	const [busy, setBusy] = useState(false);
	const expenses = useResource<Expense>("/api/expenses");
	const today = new Date().toISOString().slice(0, 10);
	const linked = expenses.items.find((e) => e.id === tax.paymentId);
	async function submit(action: object) {
		setBusy(true);
		try {
			await apiPost("/api/tax-records/" + tax.id + "/payment", action);
			refresh();
			close();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : "Payment failed");
		} finally {
			setBusy(false);
		}
	}
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<DialogContent className="max-h-[85dvh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>
						{tax.taxConfigName ?? "Tax"} · {tax.date.slice(0, 7)}
					</DialogTitle>
				</DialogHeader>
				{tax.paymentId ? (
					<>
						{linked && (
							<p>
								{linked.date.slice(0, 10)} · {linked.name} ·{" "}
								{formatMoney(linked.amount, linked.currency)}
							</p>
						)}
						<p>Unlinking keeps the expense and its account debit.</p>
						<Button disabled={busy} onClick={() => submit({ type: "estimate" })}>
							Unlink payment
						</Button>
					</>
				) : (
					<>
						<Label htmlFor="existing-payment">Link an existing expense</Label>
						<select
							className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
							id="existing-payment"
							value={expenseId}
							onChange={(e) => setExpenseId(e.target.value)}
						>
							<option value="">Choose a payment</option>
							{expenses.items
								.filter((e) => e.date.slice(0, 10) <= today)
								.map((e) => (
									<option key={e.id} value={e.id}>
										{e.date.slice(0, 10)} · {e.name} · {formatMoney(e.amount, e.currency)}
									</option>
								))}
						</select>
						<Button
							disabled={busy || !expenseId}
							onClick={() => submit({ type: "link", expenseId })}
						>
							Link payment
						</Button>
						<form
							className="space-y-3 border-t pt-4"
							onSubmit={(e) => {
								e.preventDefault();
								const fields = new FormData(e.currentTarget);
								void submit({
									type: "pay",
									amount: fields.get("amount"),
									date: fields.get("date"),
									accountId,
								});
							}}
						>
							<Label htmlFor="tax-account">Debit account</Label>
							<AccountSelect id="tax-account" value={accountId} onChange={setAccountId} />
							<Label htmlFor="tax-paid">Payment amount ({tax.currency})</Label>
							<Input
								id="tax-paid"
								name="amount"
								min="0.01"
								type="number"
								step="0.01"
								required
								defaultValue={tax.amount ?? ""}
							/>
							<Label htmlFor="tax-paid-date">Payment date</Label>
							<Input
								id="tax-paid-date"
								name="date"
								type="date"
								max={today}
								defaultValue={today}
								required
							/>
							<Button disabled={busy || !accountId}>Record new payment</Button>
						</form>
						{tax.status === "review" && (
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => submit({ type: "estimate" })}
							>
								Keep as estimate
							</Button>
						)}
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}
