/**
 * Convert `amount` from currency `from` into the rates' base currency.
 * `rates[X]` = units of X per 1 base (frankfurter shape), so the inverse
 * converts back to base. Missing quotes propagate an unavailable total instead of a false 1:1 conversion.
 */
export function convertToBase(
	amount: number,
	from: string,
	base: string,
	rates: Record<string, number>,
): number {
	if (from === base || amount === 0) return amount;
	const r = rates[from];
	return Number.isFinite(r) && r > 0 ? amount / r : NaN;
}

/**
 * Format a numeric amount as currency. Falls back to a plain fixed-2 string
 * with the raw code if the runtime rejects the currency code.
 */
export function formatMoney(amount: number, currency = "USD"): string {
	if (!Number.isFinite(amount)) return "Rate unavailable";
	try {
		return new Intl.NumberFormat(undefined, {
			style: "currency",
			currency,
			minimumFractionDigits: 2,
			maximumFractionDigits: 2,
		}).format(amount);
	} catch {
		return `${amount.toFixed(2)} ${currency}`;
	}
}

export function originalTotals(rows: { amount: number | null; currency: string | null }[]) {
	const totals = new Map<string, number>();
	for (const { amount, currency } of rows) {
		if (amount == null || !currency) continue;
		totals.set(currency, (totals.get(currency) ?? 0) + amount);
	}
	return [...totals].map(([currency, amount]) => `${currency} ${amount.toFixed(2)}`).join(" · ");
}

export function displayTotal(
	value: number,
	currency: string,
	rows: { amount: number | null; currency: string | null }[],
) {
	return Number.isFinite(value)
		? formatMoney(value, currency)
		: `Rate unavailable · ${originalTotals(rows)}`;
}
