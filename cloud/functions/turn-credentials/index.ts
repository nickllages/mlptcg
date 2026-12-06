// Supabase Edge Function: hands out short-lived Cloudflare TURN (relay) logins for online games.
// The Cloudflare secret stays here; the website and apps only ever see logins that expire after a day.
// Secrets (set in Supabase: Edge Functions > Secrets): CF_TURN_KEY_ID, CF_TURN_API_TOKEN.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const keyId = Deno.env.get("CF_TURN_KEY_ID"), token = Deno.env.get("CF_TURN_API_TOKEN");
  if (!keyId || !token) return Response.json({ error: "TURN isn't configured" }, { status: 500, headers: CORS });
  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: 86400 }),
  });
  if (!r.ok) return Response.json({ error: `Cloudflare answered ${r.status}` }, { status: 502, headers: CORS });
  const j = await r.json();
  const ice = Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
  return Response.json({ iceServers: ice, ttl: 86400 }, { headers: { ...CORS, "Cache-Control": "no-store" } });
});
