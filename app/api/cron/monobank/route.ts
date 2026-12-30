import { syncStatement } from "@/lib/monobank";

export async function POST(req: Request) {
	const secret = process.env.CRON_SECRET;
	if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
		return new Response(null, { status: 401 });
	if (!process.env.MONOBANK_TOKEN) return Response.json({ enabled: false });
	try {
		const result = await syncStatement();
		return Response.json(result, { status: result.truncated ? 206 : 200 });
	} catch {
		return Response.json({ error: "Monobank sync failed" }, { status: 503 });
	}
}

export const GET = POST;
