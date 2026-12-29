"use client";

import useSWR from "swr";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { fetcher } from "@/lib/api-client";

type AccountOption = {
	id: string;
	name: string;
	currency: string;
	isDefault: boolean;
};

/**
 * Optional account picker shared by the money dialogs. `allowDefault` is for
 * create forms: leaving it on "Default account" sends null so the server can
 * resolve the user's default at save/posting time.
 */
export function AccountSelect({
	id,
	value,
	onChange,
	allowDefault = false,
	disabled,
	allowUnlinked = false,
}: {
	id?: string;
	value: string | null;
	onChange: (accountId: string | null) => void;
	allowDefault?: boolean;
	disabled?: boolean;
	allowUnlinked?: boolean;
}) {
	const { data: accounts = [] } = useSWR<AccountOption[]>("/api/accounts", fetcher);
	const fallback = allowDefault ? "default" : "none";
	const defaultAccount = accounts.find((a) => a.isDefault);

	return (
		<Select
			value={value ?? fallback}
			onValueChange={(v) => onChange(v === "default" || v === "none" ? null : v)}
			disabled={disabled}
		>
			<SelectTrigger id={id}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{allowDefault ? (
					<SelectItem value="default">
						{defaultAccount ? `Default · ${defaultAccount.name}` : "Default account (none set)"}
					</SelectItem>
				) : (
					<SelectItem value="none">No account</SelectItem>
				)}
				{allowUnlinked && allowDefault && <SelectItem value="unlinked">No account</SelectItem>}
				{accounts.map((a) => (
					<SelectItem key={a.id} value={a.id}>
						{a.name} · {a.currency}
						{a.isDefault ? " (default)" : ""}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
