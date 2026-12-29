import { postDue } from "./post-due";

export async function postDueRenewals(userId?: string) {
	const { posted, failed, count } = await postDue("subscription", userId);
	return { posted, failed, subscriptions: count };
}
