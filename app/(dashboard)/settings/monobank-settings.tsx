"use client";

import { CreditCard } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { ApiClientError, apiGet, apiPost, apiPut } from "@/lib/api-client";

type BankCard = { bankId: string; label: string; proof: string };
type Settings = {
	configured: boolean;
	accounts: { id: string; name: string }[];
	link: {
		bankId: string;
		cardLabel: string;
		accountId: string;
		enabled: boolean;
	} | null;
};
type Connection = { cards: BankCard[]; webhook: boolean };
const endpoint = "/api/monobank";
const selectClass =
	"h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

export function MonobankSettings() {
	const [settings, setSettings] = useState<Settings>();
	const [connection, setConnection] = useState<Connection>();
	const [bankId, setBankId] = useState("");
	const [accountId, setAccountId] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	const load = useCallback(() => {
		return apiGet<Settings>(endpoint).then((data) => {
			setSettings(data);
			setBankId(data.link?.bankId ?? "");
			setAccountId(data.link?.accountId ?? "");
		});
	}, []);

	useEffect(() => {
		load().catch((err) => {
			if (!(err instanceof ApiClientError && err.status === 403))
				setError("Could not load Monobank settings.");
		});
	}, [load]);

	const link = settings?.link;
	const enabled = Boolean(link?.enabled);
	const card = connection?.cards.find((item) => item.bankId === bankId);
	const account = settings?.accounts.find((item) => item.id === accountId);
	const canEnable =
		settings?.configured && account && (card || link?.bankId === bankId);

	async function run(action: () => Promise<void>) {
		setError("");
		setBusy(true);
		try {
			await action();
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not update Monobank.",
			);
		} finally {
			setBusy(false);
		}
	}

	async function testConnection() {
		const result = await apiPost<Connection>(endpoint, {});
		setConnection(result);
		setBankId(
			result.cards.find((item) => item.bankId === link?.bankId)?.bankId ?? "",
		);
	}

	async function toggle() {
		await apiPut(endpoint, {
			enabled: !enabled,
			card: !enabled && card ? { ...card, accountId } : undefined,
		});
		await load();
	}

	if (!settings && !error) return null;
	return (
		<Card className="lg:col-span-2">
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<CreditCard className="size-4" /> Monobank
				</CardTitle>
			</CardHeader>
			<CardContent className="space-y-4">
				{settings && (
					<>
						<div className="flex items-center justify-between gap-4">
							<div>
								<Label htmlFor="monobank-enabled">
									Automatic expense imports
								</Label>
								<p className="mt-1 text-sm text-muted-foreground">
									{enabled
										? "Importing purchases, including pending payments."
										: "Only purchases made after you turn this on will import."}
								</p>
							</div>
							<button
								type="button"
								id="monobank-enabled"
								role="switch"
								aria-checked={enabled}
								disabled={busy || (!enabled && !canEnable)}
								onClick={() => run(toggle)}
								className="h-7 w-12 shrink-0 rounded-full bg-muted-foreground/40 p-1 focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-primary disabled:opacity-60"
							>
								<span
									className={`block size-5 rounded-full bg-white transition-transform ${enabled ? "translate-x-5" : ""}`}
								/>
							</button>
						</div>
						{!settings.configured && (
							<p className="text-sm">
								Set MONOBANK_TOKEN on the server to connect.
							</p>
						)}
						{!settings.accounts.length && (
							<p className="text-sm">Create a UAH account in Accounts first.</p>
						)}
						{(connection || link) && (
							<div className="grid gap-4 sm:grid-cols-2">
								<div className="space-y-2">
									<Label htmlFor="monobank-card">Monobank card</Label>
									<select
										id="monobank-card"
										className={selectClass}
										value={bankId}
										disabled={busy || enabled || !connection}
										onChange={(e) => setBankId(e.target.value)}
									>
										<option value="">Choose a card</option>
										{!connection && link && (
											<option value={link.bankId}>{link.cardLabel}</option>
										)}
										{connection?.cards.map((item) => (
											<option key={item.bankId} value={item.bankId}>
												{item.label}
											</option>
										))}
									</select>
								</div>
								<div className="space-y-2">
									<Label htmlFor="monobank-account">Dashboard account</Label>
									<select
										id="monobank-account"
										className={selectClass}
										value={accountId}
										disabled={busy || enabled || !connection}
										onChange={(e) => setAccountId(e.target.value)}
									>
										<option value="">Choose a UAH account</option>
										{settings.accounts.map((item) => (
											<option key={item.id} value={item.id}>
												{item.name}
											</option>
										))}
									</select>
								</div>
							</div>
						)}
						{enabled && (
							<p className="text-sm text-muted-foreground">
								Turn imports off to change the linked account.
							</p>
						)}
						<div className="flex flex-wrap items-center gap-3">
							<Button
								variant="outline"
								disabled={busy || !settings.configured}
								onClick={() => run(testConnection)}
							>
								Test connection &amp; load cards
							</Button>
							{connection && (
								<p role="status" className="text-sm text-muted-foreground">
									Connected. {connection.cards.length} UAH cards found.{" "}
									{connection.webhook
										? "Live updates connected."
										: "Live updates need webhook setup. Scheduled imports run daily."}
								</p>
							)}
						</div>
					</>
				)}
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
			</CardContent>
		</Card>
	);
}
