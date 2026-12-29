import { prisma } from "@/lib/db";
import { expandEvents, type CalendarEventRow } from "@/lib/calendar/expand";
import { serializeCalendarEvent } from "@/lib/api/resources";
import { escapeHtml, sendTelegramMessage } from "@/lib/telegram";

export async function sendTimedReminders(now = new Date()) {
	const settings = await prisma.userSettings.findMany({
		where: { notifyEvents: true, telegramChatId: { not: null } },
	});
	let sent = 0;
	let failed = 0;
	for (const { userId, telegramChatId } of settings) {
		if (!telegramChatId) continue;
		const rows = await prisma.calendarEvent.findMany({ where: { userId } });
		const from = new Date(now.getTime() - 5 * 60000);
		const to = new Date(now.getTime() + 28 * 86400000);
		const events = expandEvents(
			rows.map(serializeCalendarEvent) as CalendarEventRow[],
			from.toISOString(),
			to.toISOString(),
		);
		for (const event of events) {
			if (event.reminderMinutes === null) continue;
			const startAt = new Date(event.start);
			const due = startAt.getTime() - event.reminderMinutes * 60000;
			if (due > now.getTime() || (startAt < now && event.reminderMinutes > 0)) continue;
			const key = { userId, eventId: event.eventId, startAt };
			const claim = await prisma.sentReminder.createMany({ data: [key], skipDuplicates: true });
			if (!claim.count) continue;
			try {
				const time = event.allDay
					? event.start.slice(0, 10)
					: event.start.slice(0, 16).replace("T", " ") + " UTC";
				await sendTelegramMessage(telegramChatId, `📅 ${escapeHtml(event.title)} · ${time}`);
				sent++;
			} catch (error) {
				await prisma.sentReminder.delete({ where: { userId_eventId_startAt: key } });
				failed++;
				console.error("Reminder delivery failed", { userId, eventId: event.eventId, error });
			}
		}
	}
	return { sent, failed };
}
