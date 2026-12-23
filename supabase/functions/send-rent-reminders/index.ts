// Retired legacy sender. Keep this fail-closed unless explicitly approved for replacement.
// Deploy with gateway JWT verification ON. Even valid tokens cannot initiate sends.
Deno.serve((_request: Request) => new Response(JSON.stringify({ ok: false, code: "LEGACY_RENT_REMINDERS_DISABLED" }), { status: 410, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } }));
