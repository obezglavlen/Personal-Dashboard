"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { TaxSidebar } from "./tax-sidebar";

export default function TaxesLayout({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-4 xl:flex xl:items-start xl:gap-6 xl:space-y-0">
      {/* Main content — takes remaining width on xl+, full width below */}
      <div className="min-w-0 flex-1 xl:order-1">{children}</div>

      {/* Desktop sidebar — fixed-width column on the right at xl+ */}
      <aside className="hidden w-full shrink-0 xl:block xl:w-80 xl:order-2">
        <TaxSidebar />
      </aside>

      {/* Mobile collapsible — placed below the table on phones.
          Keeping it at the top of the page on mobile would push records
          below the fold; users add tax types infrequently so the bottom
          accordion is the right trade-off. */}
      <div className="xl:hidden">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="mobile-tax-sidebar"
          className="flex w-full items-center justify-between rounded-md border border-border bg-card px-4 py-3 text-sm font-medium"
        >
          <span>Manage tax types</span>
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        {open && (
          <div id="mobile-tax-sidebar" className="mt-3 animate-in fade-in-0 slide-in-from-top-[4px]">
            <TaxSidebar />
          </div>
        )}
      </div>
    </div>
  );
}