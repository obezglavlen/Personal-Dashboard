export function TagChips({ tags }: { tags: string[] }) {
	if (tags.length === 0) return null;
	return (
		<div className="flex flex-wrap gap-1">
			{tags.map((t) => (
				<span key={t} className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
					{t}
				</span>
			))}
		</div>
	);
}
