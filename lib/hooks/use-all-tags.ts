"use client";

import useSWR from "swr";
import { fetcher } from "@/lib/api-client";

/**
 * The signed-in user's shared tag catalog (`/api/tags`), used as the
 * autocomplete source in every tag-bearing modal so a tag used anywhere is
 * suggested everywhere. Returns most-used names first; empty until loaded.
 */
export function useAllTags(): string[] {
	const { data } = useSWR<string[]>(
		"/api/tags",
		(url: string) => fetcher(`${url}?sort=usage`),
		{
			revalidateOnFocus: false,
		},
	);
	return data ?? [];
}
