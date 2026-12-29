export const EXPORT_VERSION = 1;

/** Version 1 exports only these eight resources; it is NOT a complete backup. */
export const BACKUP_SCOPE = {
	partial: true,
	included: [
		"bookmarks",
		"notes",
		"tasks",
		"subscriptions",
		"taxConfigs",
		"taxRecords",
		"income",
		"expenses",
	],
	omitted: [
		"budgets",
		"financialAccounts",
		"goals",
		"recurringTransactions",
		"calendarEvents",
		"userSettings",
		"tags",
		"netWorthSnapshots",
	],
	replaceDeletes: [
		"bookmarks",
		"notes",
		"tasks",
		"subscriptions",
		"taxConfigs",
		"taxRecords",
		"income",
		"expenses",
	],
	importLimitations: [
		"Import creates new IDs and created/updated timestamps, not a byte-for-byte restore.",
		"Subscription lastPostedAt is omitted. Imported auto-posting is paused until reviewed.",
		"Account links on expenses, income, and subscriptions are not restored (financial accounts are not exported).",
		"Tax record dates are normalized to the first of their month on import.",
	],
} as const;

