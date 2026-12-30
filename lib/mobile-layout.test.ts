import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CheckSquare } from "lucide-react";
import { describe, expect, it } from "vitest";
import { StatCard } from "@/components/shared/stat-card";

const read = (path: string) => readFileSync(path, "utf8");

/**
 * Guards for the mobile pass. `grid` with only breakpoint column counts leaves
 * a single implicit `max-content` track on phones, so an unbreakable card blows
 * past the viewport; pinning `grid-cols-1` (minmax(0,1fr)) caps the track.
 */
describe("mobile layout guards", () => {
	it("every card grid pins a single mobile column", () => {
		const files = [
			"app/(dashboard)/budgets/budget-client.tsx",
			"app/(dashboard)/bookmarks/bookmark-client.tsx",
			"app/(dashboard)/notes/note-client.tsx",
			"app/(dashboard)/net-worth/net-worth-client.tsx",
			"app/(dashboard)/recurring/recurring-client.tsx",
			"app/(dashboard)/subscriptions/subscription-client.tsx",
			"app/(dashboard)/settings/settings-client.tsx",
			"app/(dashboard)/tools/tools-client.tsx",
		];
		for (const file of files) {
			const offenders = [
				...read(file).matchAll(/className="grid\s+((?!grid-cols)[^"]*)"/g),
			];
			expect(
				offenders.map((m) => m[0]),
				`${file} has a grid with no base column count`,
			).toEqual([]);
		}
	});

	it("lets dashboard card headings and payment links wrap as whole items", () => {
		const css = read("app/globals.css");
		const renewals = read("app/(dashboard)/renewals-widget.tsx");
		expect(css).toContain("overflow-wrap: break-word;");
		expect(renewals).toContain("flex flex-row flex-wrap items-center");
		expect(renewals).toContain("flex flex-wrap gap-x-3 gap-y-1");
		expect(renewals.match(/whitespace-nowrap underline/g)).toHaveLength(2);
	});

	it("stat cards use mobile-safe padding and value sizing", () => {
		const html = renderToStaticMarkup(
			createElement(StatCard, {
				title: "Tasks",
				value: "12 / 30",
				icon: CheckSquare,
			}),
		);
		expect(html).toContain("p-4 sm:p-6");
		expect(html).toContain("text-2xl");
		expect(html).toContain("sm:text-3xl");
		expect(html).toContain("min-w-0");
	});

	it("recurring page stacks its header actions on mobile", () => {
		const src = read("app/(dashboard)/recurring/recurring-client.tsx");
		expect(src).toContain('className="flex flex-col gap-2 sm:flex-row"');
		expect(src).toContain('className="w-full sm:w-auto"');
	});

	it("the assistant pane is measured against the dynamic viewport", () => {
		expect(read("app/(dashboard)/assistant/assistant-client.tsx")).toContain(
			"h-[calc(100dvh-8rem)]",
		);
	});

	it("keeps a touch-target floor for checkboxes on coarse pointers", () => {
		const css = read("app/globals.css");
		expect(css).toMatch(
			/@media \(pointer: coarse\)[\s\S]*input\[type="checkbox"\][\s\S]*min-width: 24px/,
		);
	});

	it("gives the dialog close button a real hit area", () => {
		expect(read("components/ui/dialog.tsx")).toContain(
			"flex h-10 w-10 items-center justify-center",
		);
	});

	it("keeps the bookmark open action a single link, not a button in a link", () => {
		const src = read("app/(dashboard)/bookmarks/bookmark-client.tsx");
		expect(src).toContain('buttonVariants({ variant: "ghost", size: "icon" })');
		expect(src).not.toMatch(/rel="noopener noreferrer">\s*<Button/);
	});
});
