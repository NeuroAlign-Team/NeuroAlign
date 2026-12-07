const baseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, "");
const anonKey = process.env.SUPABASE_ANON_KEY;

if (!baseUrl || !anonKey) {
  console.error("Set SUPABASE_URL and SUPABASE_ANON_KEY before running the health check.");
  process.exit(1);
}

const endpoint = new URL("/rest/v1/app_health", baseUrl);
endpoint.searchParams.set("select", "id,ok");
endpoint.searchParams.set("id", "eq.1");

const response = await fetch(endpoint, {
  headers: {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    Accept: "application/json",
  },
  signal: AbortSignal.timeout(10_000),
});

if (!response.ok) {
  console.error(`Supabase health check failed with HTTP ${response.status}.`);
  process.exit(1);
}

const rows = await response.json();
if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.id !== 1 || rows[0]?.ok !== true) {
  console.error("Supabase health check returned an unexpected result.");
  process.exit(1);
}

console.log("Supabase health check succeeded.");
