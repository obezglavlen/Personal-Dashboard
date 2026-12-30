"use client";

import { useSyncExternalStore } from "react";

const query = "(prefers-reduced-motion: no-preference)";

function subscribe(onChange: () => void) {
	const media = window.matchMedia(query);
	media.addEventListener("change", onChange);
	return () => media.removeEventListener("change", onChange);
}

// Recharts interpolates data in JavaScript, outside CSS motion preferences.
export function useChartMotion() {
	const isAnimationActive = useSyncExternalStore(
		subscribe,
		() => window.matchMedia(query).matches,
		() => false,
	);
	return { isAnimationActive, animationDuration: 420, animationEasing: "ease-out" as const };
}
