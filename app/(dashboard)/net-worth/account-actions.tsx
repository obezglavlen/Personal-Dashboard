"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiDelete, apiPatch, apiPost, fetcher } from "@/lib/api-client";
import { formatMoney } from "@/lib/format";
import useSWR from "swr";

import type { Account, Goal } from "./net-worth-client";

type Statement = {
	movements: {
		id: string;
		label: string;
		date: string;
		kind: string;
		delta: string;
		amount: string;
		currency: string;
		sourceId: string | null;
	}[];
	history: {
		id: string;
		name?: string;
		description: string | null;
		date: string;
		amount: string | null;
		currency: string;
		accountAmount: string | null;
	}[];
	subscriptions: { id: string; name: string }[];
	recurring: { id: string; name: string }[];
};

type Props = { accounts: Account[]; goals: Goal[]; refresh: () => void };
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Could not save");

export function AccountActions({ accounts, goals, refresh }: Props) {
	const [selected, setSelected] = useState<Account | null>(null);
	const [transfer, setTransfer] = useState(false);
	return (
		<>
			<div className="flex flex-wrap gap-2">
				{accounts.map((account) => (
					<Button key={account.id} variant="outline" onClick={() => setSelected(account)}>
						{account.name} statement
					</Button>
				))}
				{accounts.length > 1 && <Button onClick={() => setTransfer(true)}>Transfer</Button>}
			</div>
			<Dialog
				open={!!selected}
				onOpenChange={(open) => {
					if (!open) setSelected(null);
				}}
			>
				{selected && (
					<AccountStatement account={selected} refresh={refresh} close={() => setSelected(null)} />
				)}
			</Dialog>
			<Dialog open={transfer} onOpenChange={setTransfer}>
				{transfer && (
					<TransferForm
						accounts={accounts}
						goals={goals}
						refresh={refresh}
						close={() => setTransfer(false)}
					/>
				)}
			</Dialog>
		</>
	);
}

function AccountStatement({
	account,
	refresh,
	close,
}: {
	account: Account;
	refresh: () => void;
	close: () => void;
}) {
	const statement = useSWR<Statement>("/api/accounts/" + account.id + "/statement", fetcher, {
		revalidateOnMount: true,
	});
	const data = statement.data;
	const [balance, setBalance] = useState(String(account.balance));
	const [busy, setBusy] = useState(false);
	const delta = Number(balance) - account.balance;
	async function save(action: () => Promise<unknown>) {
		setBusy(true);
		try {
			await action();
			await statement.mutate();
			refresh();
			close();
		} catch (e) {
			toast.error(errorMessage(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<DialogContent className="max-h-[85dvh] overflow-y-auto">
			<DialogHeader>
				<DialogTitle>
					{account.name} · {formatMoney(account.balance, account.currency)}
				</DialogTitle>
			</DialogHeader>
			<form
				className="space-y-2"
				onSubmit={(e) => {
					e.preventDefault();
					void save(() =>
						apiPatch("/api/accounts/" + account.id, { balance, expectedBalance: account.balance, expectedCurrency: account.currency }),
					);
				}}
			>
				<Label htmlFor="observed">Observed balance ({account.currency})</Label>
				<Input
					id="observed"
					type="number"
					required
					step="0.01"
					value={balance}
					onChange={(e) => setBalance(e.target.value)}
				/>
				<Button disabled={busy || !balance || !delta}>
					Reconcile {formatMoney(delta, account.currency)}
				</Button>
			</form>
			{statement.error ? (
				<p role="alert">Could not load statement.</p>
			) : !data ? (
				<p>Loading statement…</p>
			) : (
				<>
					{(["subscriptions", "recurring"] as const).map((key) =>
						data[key].map((row) => (
							<a className="underline" key={row.id} href={"/" + key + "?id=" + row.id}>
								{row.name} · Change posting account
							</a>
						)),
					)}
					<h3 className="font-semibold">Account activity</h3>
					{data.movements.map((m) => (
						<div key={m.id} className="flex justify-between gap-3 border-t py-2">
							<div className="min-w-0 break-words">
								{m.label}
								<p className="text-xs text-muted-foreground">
									{m.date.slice(0, 10)} · {m.kind} · {formatMoney(Number(m.amount), m.currency)}
								</p>
								{m.kind === "transfer" &&
									m.sourceId &&
									!data.movements.some(
										(r) => r.kind === "reversal" && r.sourceId === m.sourceId,
									) && (
										<Button
											variant="link"
											disabled={busy}
											onClick={() => {
												if (confirm("Reverse both sides of this transfer?"))
													void save(() => apiDelete("/api/transfers/" + m.sourceId));
											}}
										>
											Reverse transfer
										</Button>
									)}
							</div>
							<span className="max-w-[55%] text-right tabular-nums">
								{formatMoney(Number(m.delta), account.currency)}
							</span>
						</div>
					))}
					{data.history.length > 0 && <h3 className="font-semibold">Before opening balance</h3>}
					{data.history.map((r) => (
						<div key={r.id} className="border-t py-2">
							{r.date.slice(0, 10)} · {r.name ?? r.description ?? "Income"} ·{" "}
							{formatMoney(Number(r.amount), r.currency)}
							{r.accountAmount !== null && (
								<p className="text-xs">
									{formatMoney(Number(r.accountAmount), account.currency)} applied
								</p>
							)}
						</div>
					))}
				</>
			)}
		</DialogContent>
	);
}

function TransferForm({ accounts, goals, refresh, close }: Props & { close: () => void }) {
	const [from, setFrom] = useState(accounts[0]);
	const [to, setTo] = useState(accounts[1]);
	const [sent, setSent] = useState("");
	const [received, setReceived] = useState("");
	const [goalId, setGoal] = useState("");
	const [busy, setBusy] = useState(false);
	const [confirmed, confirmAmount] = useState(false);
	const cross = from.currency !== to.currency;
	const today = new Date().toISOString().slice(0, 10);
	const options = accounts.map((a) => (
		<option key={a.id} value={a.id}>
			{a.name} · {a.currency}
		</option>
	));
	return (
		<DialogContent>
			<DialogHeader>
				<DialogTitle>Transfer between accounts</DialogTitle>
			</DialogHeader>
			<form
				className="space-y-3"
				onChange={() => confirmAmount(false)}
				onSubmit={async (e) => {
					e.preventDefault();
					if (cross && !confirmed) {
						confirmAmount(true);
						return;
					}
					setBusy(true);
					const date = new FormData(e.currentTarget).get("date");
					try {
						await apiPost("/api/transfers", {
							fromId: from.id,
							toId: to.id,
							sent,
							received: cross ? received : sent,
							date,
							goalId: goalId || undefined,
						});
						refresh();
						close();
					} catch (e) {
						toast.error(errorMessage(e));
					} finally {
						setBusy(false);
					}
				}}
			>
				<Label htmlFor="from">From</Label>
				<select
					id="from"
					className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
					value={from.id}
					onChange={(e) => setFrom(accounts.find((a) => a.id === e.target.value)!)}
				>
					{options}
				</select>
				<Label htmlFor="to">To</Label>
				<select
					id="to"
					className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
					value={to.id}
					onChange={(e) => {
						setTo(accounts.find((a) => a.id === e.target.value)!);
						setGoal("");
						setReceived("");
					}}
				>
					{options}
				</select>
				<Label htmlFor="sent">Sent ({from.currency})</Label>
				<Input
					id="sent"
					required
					type="number"
					step="0.01"
					min="0.01"
					value={sent}
					onChange={(e) => setSent(e.target.value)}
				/>
				{cross && (
					<>
						<Label htmlFor="received">Received ({to.currency})</Label>
						<Input
							id="received"
							required
							type="number"
							step="0.01"
							min="0.01"
							value={received}
							onChange={(e) => setReceived(e.target.value)}
						/>
					</>
				)}
				<Label htmlFor="transfer-date">Date</Label>
				<Input
					id="transfer-date"
					name="date"
					required
					type="date"
					max={today}
					defaultValue={today}
				/>
				<Label htmlFor="goal">Allocate to savings goal</Label>
				<select
					id="goal"
					className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
					value={goalId}
					onChange={(e) => setGoal(e.target.value)}
				>
					<option value="">No allocation</option>
					{goals
						.filter((g) => g.accountId === to.id && g.currency === to.currency)
						.map((g) => (
							<option key={g.id} value={g.id}>
								{g.name}
							</option>
						))}
				</select>
				{confirmed && (
					<p>
						Debit {formatMoney(Number(sent), from.currency)} and credit{" "}
						{formatMoney(Number(received), to.currency)}.
					</p>
				)}
				<Button disabled={busy || from.id === to.id}>
					{cross && !confirmed ? "Review amounts" : "Confirm transfer"}
				</Button>
			</form>
		</DialogContent>
	);
}
