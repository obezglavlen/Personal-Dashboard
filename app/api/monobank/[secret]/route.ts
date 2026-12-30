import { timingSafeEqual } from "node:crypto";
import { event, importPurchase } from "@/lib/monobank";

type Context = { params: Promise<{ secret: string }> };

async function authorized(ctx: Context) {
	const expected = process.env.MONOBANK_WEBHOOK_SECRET;
	if (!expected || expected.length < 32) return false;
	const supplied = Buffer.from((await ctx.params).secret);
	const key = Buffer.from(expected);
	return supplied.length === key.length && timingSafeEqual(supplied, key);
}

export async function GET(_: Request, ctx: Context) {
	return new Response(null, { status: (await authorized(ctx)) ? 200 : 404 });
}

export async function POST(req: Request, ctx: Context) {
	if (!(await authorized(ctx))) return new Response(null, { status: 404 });
	const payload = event.safeParse(await req.json().catch(() => null));
	if (!payload.success) return new Response(null, { status: 400 });
	const { account, statementItem } = payload.data.data;
	try {
		await importPurchase(account, statementItem);
		return new Response(null, { status: 200 });
	} catch {
		return new Response(null, { status: 503 });
	}
}
