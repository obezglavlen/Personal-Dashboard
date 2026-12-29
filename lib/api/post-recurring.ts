import { postDue } from "./post-due";

export async function postDueRecurring(userId?: string) {
	const { posted, failed, count } = await postDue("recurring", userId);
	return { posted, failed, recurring: count };
}
