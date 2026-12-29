"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { recurringDueDates, nextRenewal, type Period } from "@/lib/recurring-dates";

export function PostingPreview({
	schedule,
	close,
	enable,
}: {
	schedule: {
		name: string;
		startDate: string;
		endDate?: string | null;
		lastPostedAt: string | null;
		period: Period;
		currency: string;
		price?: number;
		amount?: number;
	};
	close: () => void;
	enable: (choice: "next" | "missed") => Promise<void>;
}) {
	const [busy, setBusy] = useState(false);
	const dates = recurringDueDates(
		schedule.startDate,
		schedule.period,
		schedule.lastPostedAt,
		schedule.endDate ?? null,
	);
	const amount = schedule.price ?? schedule.amount ?? 0;
	const next = nextRenewal(schedule.startDate, schedule.period, new Date(Date.now() + 86400000));
	const ended = schedule.endDate && next > new Date(schedule.endDate);
	async function submit(choice: "next" | "missed") {
		setBusy(true);
		try {
			await enable(choice);
			close();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : "Could not enable posting");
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
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Auto-post · {schedule.name}</DialogTitle>
				</DialogHeader>
				{dates.length > 0 && (
					<p>
						{dates.length} due · {formatMoney(amount * dates.length, schedule.currency)} ·{" "}
						{dates[0].toISOString().slice(0, 10)} to {dates.at(-1)?.toISOString().slice(0, 10)}
					</p>
				)}
				<p>
					{ended
						? "No future charges"
						: `Next charge ${next.toISOString().slice(0, 10)} · ${formatMoney(amount, schedule.currency)}`}
				</p>
				<Button disabled={busy || !!ended} onClick={() => submit("next")}>
					Start with the next charge
				</Button>
				{dates.length > 0 && (
					<Button disabled={busy} variant="outline" onClick={() => submit("missed")}>
						Post missed charges on the next run
					</Button>
				)}
			</DialogContent>
		</Dialog>
	);
}
