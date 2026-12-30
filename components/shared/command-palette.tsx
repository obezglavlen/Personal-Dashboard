"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { fetcher } from "@/lib/api-client";
import { NAV_ITEMS } from "@/lib/nav/items";

type SearchHit = {
	key: string;
	group: string;
	label: string;
	sub?: string;
	href: string;
	external?: boolean;
};

interface Result {
	key: string;
	group: string;
	label: string;
	sub?: string;
	onSelect: () => void;
}

export function CommandPalette({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (v: boolean) => void;
}) {
	const router = useRouter();
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	const openerRef = useRef<HTMLElement | null>(null);

	const [term, setTerm] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setTerm(query.trim()), 180);
		return () => clearTimeout(timer);
	}, [query]);
	const { data: hits, error } = useSWR<SearchHit[]>(
		open && term && term === query.trim() ? "/api/search?q=" + encodeURIComponent(term) : null,
		fetcher,
	);

	const close = useCallback(() => {
		onOpenChange(false);
	}, [onOpenChange]);

	const results = useMemo<Result[]>(() => {
		const q = query.trim().toLowerCase();
		const match = (s: string) => s.toLowerCase().includes(q);
		const out: Result[] = [];

		// Navigation is always available; with no query, show all pages.
		for (const item of NAV_ITEMS) {
			if (q && !match(item.label)) continue;
			out.push({
				key: `nav:${item.href}`,
				group: "Go to",
				label: item.label,
				onSelect: () => {
					router.push(item.href);
					close();
				},
			});
		}

		if (q && term === query.trim()) {
			for (const hit of hits ?? [])
				out.push({
					...hit,
					onSelect: () => {
						if (hit.external) window.open(hit.href, "_blank", "noopener,noreferrer");
						else router.push(hit.href);
						close();
					},
				});
		}
		return out;
	}, [query, router, close, term, hits]);

	// Reset search state each time the palette is opened.
	useEffect(() => {
		if (open) {
			setQuery("");
			setTerm("");
			setActive(0);
		}
	}, [open]);

	// Clamp the active index whenever the result set shrinks.
	useEffect(() => {
		setActive((a) => Math.min(a, Math.max(0, results.length - 1)));
	}, [results.length]);

	function onKeyDown(e: React.KeyboardEvent) {
		if (e.key === "ArrowDown") {
			e.preventDefault();
			setActive((a) => Math.min(a + 1, results.length - 1));
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			setActive((a) => Math.max(a - 1, 0));
		} else if (e.key === "Enter") {
			e.preventDefault();
			results[active]?.onSelect();
		}
	}

	// Group rendering: keep insertion order of first appearance.
	const groups: { name: string; items: { r: Result; index: number }[] }[] = [];
	results.forEach((r, index) => {
		let g = groups.find((x) => x.name === r.group);
		if (!g) {
			g = { name: r.group, items: [] };
			groups.push(g);
		}
		g.items.push({ r, index });
	});

	return (
		<DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
			<DialogPrimitive.Portal>
				<DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
				<DialogPrimitive.Content
					className="fixed left-1/2 top-[12dvh] z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-[8px] data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
					aria-modal="true"
					aria-describedby={undefined}
					onOpenAutoFocus={() => {
						openerRef.current = document.activeElement as HTMLElement | null;
					}}
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						if (openerRef.current?.isConnected) openerRef.current.focus();
					}}
				>
					<DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
					<input
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={onKeyDown}
						placeholder="Search or jump to…"
						className="w-full border-b border-border bg-transparent px-4 py-3 text-base sm:text-sm outline-none placeholder:text-muted-foreground"
						aria-label="Search"
					/>
					<ul className="max-h-[60dvh] overflow-y-auto p-2">
						{results.length === 0 ? (
							<li className="px-3 py-6 text-center text-sm text-muted-foreground">
								{error ? "Search unavailable" : query.trim() && !hits ? "Searching…" : "No results"}
								.
							</li>
						) : (
							groups.map((g) => (
								<li key={g.name}>
									<p className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">
										{g.name}
									</p>
									<ul>
										{g.items.map(({ r, index }) => (
											<li key={r.key}>
												<button
													type="button"
													onClick={() => r.onSelect()}
													onMouseEnter={() => setActive(index)}
													className={`flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left text-sm transition-colors duration-100 ${
														index === active
															? "bg-accent text-accent-foreground"
															: "hover:bg-accent/50"
													}`}
												>
													<span className="font-medium">{r.label}</span>
													{r.sub && (
														<span className="max-w-full truncate text-xs text-muted-foreground">{r.sub}</span>
													)}
												</button>
											</li>
										))}
									</ul>
								</li>
							))
						)}
					</ul>
				</DialogPrimitive.Content>
			</DialogPrimitive.Portal>
		</DialogPrimitive.Root>
	);
}
