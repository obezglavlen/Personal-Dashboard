"use client";

import { Check, Plus, Search, X } from "lucide-react";
import * as React from "react";
import { normalizeTags } from "@/lib/tags";
import { cn } from "@/lib/utils";

interface TagInputProps {
	value: string[];
	onChange: (next: string[]) => void;
	/** Existing tags offered as autocomplete suggestions. */
	suggestions?: string[];
	placeholder?: string;
	id?: string;
	/** Accessible name for unlabeled uses (e.g. tag filters). */
	ariaLabel?: string;
	/** When false, the user can only pick existing suggestions (no free text). */
	allowCreate?: boolean;
	className?: string;
}

const norm = (s: string) => s.trim().toLowerCase();

type Option = { type: "tag" | "create"; value: string };

/** An in-dialog combobox: the scrollable list stays in the modal's DOM and scroll
 * area, rather than portaling behind its focus trap/pointer-event layer. */
export function TagInput({
	value,
	onChange,
	suggestions = [],
	allowCreate = true,
	placeholder = allowCreate ? "Search or create…" : "Search tags…",
	id,
	ariaLabel = "Tags",
	className,
}: TagInputProps) {
	const [query, setQuery] = React.useState("");
	const [open, setOpen] = React.useState(false);
	const [activeIndex, setActiveIndex] = React.useState(-1);
	const [placement, setPlacement] = React.useState<"top" | "bottom">("bottom");
	const [availableHeight, setAvailableHeight] = React.useState(192);
	const [aboveOffset, setAboveOffset] = React.useState(0);
	const containerRef = React.useRef<HTMLDivElement>(null);
	const inputRef = React.useRef<HTMLInputElement>(null);
	const listRef = React.useRef<HTMLDivElement>(null);
	const listId = React.useId();

	const selectedSet = React.useMemo(() => new Set(value.map(norm)), [value]);
	const catalog = React.useMemo(
		() => normalizeTags(suggestions),
		[suggestions],
	);
	const search = norm(query);
	const quickPicks = search ? [] : catalog.slice(0, 5);
	const filtered = catalog
		.slice(quickPicks.length)
		.filter((tag) => !selectedSet.has(norm(tag)) && norm(tag).includes(search))
		.sort((a, b) => a.localeCompare(b));

	const canCreate =
		allowCreate &&
		query.trim().length > 0 &&
		!selectedSet.has(search) &&
		!catalog.some((s) => norm(s) === search);

	const options: Option[] = [
		...quickPicks.map((value) => ({ type: "tag" as const, value })),
		...filtered.map((value) => ({ type: "tag" as const, value })),
		...(canCreate ? [{ type: "create" as const, value: query.trim() }] : []),
	];

	React.useEffect(() => {
		setActiveIndex((i) => (i >= options.length ? -1 : i));
	}, [options.length]);

	const showDropdown = open && options.length > 0;

	React.useEffect(() => {
		if (!open) return;
		function onPointerDown(e: PointerEvent) {
			if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
		}
		document.addEventListener("pointerdown", onPointerDown, true);
		return () =>
			document.removeEventListener("pointerdown", onPointerDown, true);
	}, [open]);

	// Dialog handles Escape at document capture phase. Intercept it on window
	// only when the combobox owns focus, so the first Escape closes the list and
	// the next one closes the enclosing dialog.
	React.useEffect(() => {
		if (!showDropdown) return;
		function onKeyDownCapture(e: KeyboardEvent) {
			if (
				e.key === "Escape" &&
				containerRef.current?.contains(e.target as Node)
			) {
				e.preventDefault();
				e.stopImmediatePropagation();
				setOpen(false);
			}
		}
		window.addEventListener("keydown", onKeyDownCapture, true);
		return () => window.removeEventListener("keydown", onKeyDownCapture, true);
	}, [showDropdown]);

	// Anchor inside the dialog (not a body portal), and flip above the field
	// when there is less room below. Measuring the dialog's visible scroll box
	// prevents the list from moving the header/close button out of view.
	React.useLayoutEffect(() => {
		if (!showDropdown) return;
		const anchor = containerRef.current;
		if (!anchor) return;
		const dialog = anchor.closest<HTMLElement>("[role='dialog']");
		const viewport = window.visualViewport;
		function measure() {
			if (!anchor) return;
			const rect = anchor.getBoundingClientRect();
			const bounds = dialog?.getBoundingClientRect();
			const top = Math.max(bounds?.top ?? 0, viewport?.offsetTop ?? 0);
			const bottom = Math.min(
				bounds?.bottom ?? window.innerHeight,
				(viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight),
			);
			// Reserve the dialog close button's hit area when opening upward.
			const close = dialog?.querySelector("[data-dialog-close]");
			const closeBounds = close?.getBoundingClientRect();
			const safeTop =
				closeBounds &&
				closeBounds.right > rect.left &&
				closeBounds.left < rect.right
					? Math.max(top, closeBounds.bottom)
					: top;
			// With many wrapped chips, the popup can cover the chips while
			// keeping the search field and its keyboard focus visible.
			const field = inputRef.current?.getBoundingClientRect();
			const offset =
				field && rect.top - safeTop < 108 && bottom - rect.bottom < 108
					? Math.max(0, field.top - rect.top - 6)
					: 0;
			setAboveOffset(offset);
			const above = Math.max(0, rect.top + offset - safeTop);
			const below = Math.max(0, bottom - rect.bottom);
			const side =
				below >=
					Math.min(192, listRef.current?.scrollHeight || options.length * 40) ||
				below >= above
					? "bottom"
					: "top";
			setPlacement(side);
			setAvailableHeight(
				Math.max(0, Math.min(192, (side === "top" ? above : below) - 8)),
			);
		}
		measure();
		window.addEventListener("resize", measure);
		window.addEventListener("scroll", measure, true);
		viewport?.addEventListener("resize", measure);
		viewport?.addEventListener("scroll", measure);
		return () => {
			window.removeEventListener("resize", measure);
			window.removeEventListener("scroll", measure, true);
			viewport?.removeEventListener("resize", measure);
			viewport?.removeEventListener("scroll", measure);
		};
	}, [showDropdown, options.length]);

	// A wrapped selection can move the focused input below the dialog fold.
	React.useLayoutEffect(() => {
		const input = inputRef.current;
		if (value.length && input && document.activeElement === input) {
			input.scrollIntoView?.({ block: "nearest" });
		}
	}, [value.length]);

	// Focus remains in the text field; keep its aria-activedescendant visibly
	// inside the scroll box when keyboard navigation reaches lower suggestions.
	React.useLayoutEffect(() => {
		if (!showDropdown || activeIndex < 0 || !availableHeight) return;
		const list = listRef.current;
		const option = document.getElementById(`${listId}-opt-${activeIndex}`);
		if (!list || !option) return;
		if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
		else if (
			option.offsetTop + option.offsetHeight >
			list.scrollTop + list.clientHeight
		) {
			list.scrollTop =
				option.offsetTop + option.offsetHeight - list.clientHeight;
		}
	}, [showDropdown, activeIndex, listId, availableHeight]);

	function addTag(tag: string) {
		const t = tag.trim();
		if (t && !selectedSet.has(norm(t))) onChange([...value, t]);
		setQuery("");
		setActiveIndex(-1);
		setOpen(false);
	}

	function removeTag(tag: string) {
		onChange(value.filter((t) => norm(t) !== norm(tag)));
	}

	function commit(index: number) {
		const opt = options[index];
		if (!opt) return;
		if (selectedSet.has(norm(opt.value))) {
			removeTag(opt.value);
			setActiveIndex(-1);
			setOpen(false);
		} else addTag(opt.value);
	}

	function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
		if (e.nativeEvent.isComposing) return;
		if (e.key === "Tab") {
			setOpen(false);
		} else if (e.key === "ArrowDown") {
			e.preventDefault();
			setOpen(true);
			if (options.length > 0) setActiveIndex((i) => (i + 1) % options.length);
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			setOpen(true);
			if (options.length > 0)
				setActiveIndex((i) => (i <= 0 ? options.length - 1 : i - 1));
		} else if (e.key === "Enter" || (e.key === "," && query.trim())) {
			if (!showDropdown && !query.trim()) return;
			e.preventDefault();
			if (showDropdown && activeIndex >= 0) commit(activeIndex);
			else if (query.trim()) {
				if (filtered.length > 0 && !canCreate) addTag(filtered[0]);
				else if (canCreate) addTag(query);
			} else if (showDropdown)
				commit(options.findIndex((opt) => !selectedSet.has(norm(opt.value))));
		} else if (e.key === "Backspace" && !query && value.length > 0) {
			removeTag(value[value.length - 1]);
		}
	}

	return (
		<div ref={containerRef} className={cn("relative min-w-0", className)}>
			<div className="flex min-h-10 w-full min-w-0 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-3 py-0 text-sm ring-offset-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
				{value.map((tag) => (
					<button
						key={tag}
						type="button"
						onClick={() => {
							removeTag(tag);
							inputRef.current?.focus();
							setOpen(false);
						}}
						className="my-1 inline-flex animate-in fade-in-0 zoom-in-95 duration-150 min-h-8 max-w-full items-center gap-2 rounded-full bg-primary px-3 py-1 text-left text-sm font-medium text-primary-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
						aria-label={`Remove ${tag}`}
					>
						<span className="min-w-0 wrap-anywhere">{tag}</span>
						<X aria-hidden="true" className="size-4 shrink-0" />
					</button>
				))}
				<div className="flex min-w-0 flex-[1_1_11rem] items-center gap-1.5">
					<Search aria-hidden="true" className="size-4 shrink-0" />
					<input
						ref={inputRef}
						id={id}
						value={query}
						role="combobox"
						aria-label={ariaLabel}
						aria-expanded={showDropdown}
						aria-controls={showDropdown ? listId : undefined}
						aria-autocomplete="list"
						aria-activedescendant={
							showDropdown && activeIndex >= 0
								? `${listId}-opt-${activeIndex}`
								: undefined
						}
						onChange={(e) => {
							setQuery(e.target.value);
							setOpen(true);
							setActiveIndex(-1);
						}}
						onFocus={() => setOpen(true)}
						onClick={() => setOpen(true)}
						onKeyDown={onKeyDown}
						placeholder={placeholder}
						className="h-9 min-w-0 flex-1 bg-transparent px-1 text-base placeholder:text-foreground/70 focus-visible:outline-none sm:text-sm"
					/>
				</div>
			</div>

			{showDropdown && (
				<div
					ref={listRef}
					id={listId}
					role="listbox"
					aria-label={ariaLabel}
					aria-multiselectable="true"
					style={{
						maxHeight: availableHeight,
						bottom:
							placement === "top"
								? `calc(100% + 0.25rem - ${aboveOffset}px)`
								: undefined,
					}}
					className={cn(
						"absolute z-20 w-full overflow-y-auto overscroll-contain rounded-2xl border border-input bg-popover p-2 text-popover-foreground shadow-xl touch-pan-y animate-in fade-in-0 duration-150",
						placement === "bottom"
							? "top-[calc(100%+0.25rem)] slide-in-from-top-[4px]"
							: "slide-in-from-bottom-[4px]",
					)}
				>
					{quickPicks.length > 0 && (
						<div className="mb-2 text-xs font-medium text-foreground/75">
							Quick picks
						</div>
					)}
					<div className="flex flex-wrap gap-1.5">
						{options.map((opt, idx) => {
							const quick = idx < quickPicks.length;
							const selected = selectedSet.has(norm(opt.value));
							const active = idx === activeIndex;
							return (
								<React.Fragment key={`${opt.type}:${opt.value}`}>
									{idx === quickPicks.length && quickPicks.length > 0 && (
										<div className="mt-1 w-full border-t border-foreground/25 pt-2 text-xs font-medium text-foreground/75">
											More tags
										</div>
									)}
									<button
										type="button"
										tabIndex={-1}
										key={`${opt.type}:${opt.value}`}
										id={`${listId}-opt-${idx}`}
										role="option"
										aria-selected={selected}
										onMouseDown={(e) => e.preventDefault()}
										onPointerMove={(event) => {
											if (event.pointerType === "mouse") setActiveIndex(idx);
										}}
										onClick={() => {
											inputRef.current?.focus({ preventScroll: true });
											commit(idx);
										}}
										className={cn(
											"flex min-h-10 max-w-full cursor-pointer rounded-full items-center gap-2 px-3 py-2 text-left transition-colors duration-100 text-sm focus-visible:outline-2 focus-visible:outline-foreground",
											quick ? "border border-foreground/40 bg-muted" : "w-full",
											"hover:bg-primary hover:text-primary-foreground",
											(active || selected) &&
												"bg-primary text-primary-foreground",
											active &&
												"outline-2 -outline-offset-2 outline-foreground",
										)}
									>
										{opt.type === "create" && (
											<Plus aria-hidden="true" className="size-4 shrink-0" />
										)}
										<span className="min-w-0 wrap-anywhere">
											{opt.type === "create"
												? `Create “${opt.value}”`
												: opt.value}
										</span>
										{selected && (
											<Check aria-hidden="true" className="size-4 shrink-0" />
										)}
									</button>
								</React.Fragment>
							);
						})}
					</div>
				</div>
			)}
		</div>
	);
}
