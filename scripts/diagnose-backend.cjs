const https = require("https");
const fs = require("fs");
const path = require("path");

function readEnvValue(key) {
  const fromProcess = (process.env[key] || "").trim();
  if (fromProcess) return fromProcess;
  for (const name of [".env.local", ".env"]) {
    const p = path.join(__dirname, "..", name);
    if (!fs.existsSync(p)) continue;
    const match = fs.readFileSync(p, "utf8").match(new RegExp(`^${key}=([^\\r\\n]+)`, "m"));
    if (match) return match[1].trim();
  }
  return "";
}

const supabaseUrl = readEnvValue("VITE_SUPABASE_URL").replace(/\/+$/, "");
const anonKey = readEnvValue("VITE_SUPABASE_ANON_KEY");

console.log("--- TRUSTGATE AI — SUPABASE BACKEND LIVE DIAGNOSTICS ---");
console.log("Supabase URL:", supabaseUrl || "(missing)");
console.log("Has Publishable/Anon Key:", Boolean(anonKey));

function req(method, urlStr, headers = {}, body = null) {
  return new Promise((resolve) => {
    const url = new URL(urlStr);
    const options = {
      method,
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      headers: {
        Accept: "application/json",
        ...headers,
      },
    };
    const r = https.request(options, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, raw: data.slice(0, 500) });
        }
      });
    });
    r.on("error", (err) => resolve({ error: err.message }));
    if (body) r.write(body);
    r.end();
  });
}

async function run() {
  if (!supabaseUrl || !supabaseUrl.includes(".supabase.co")) {
    console.error("[FAIL] Invalid or missing VITE_SUPABASE_URL in .env.local/.env");
    process.exitCode = 1;
    return;
  }
  if (!anonKey || anonKey.includes("service_role") || anonKey.startsWith("sb_secret_")) {
    console.error("[FAIL] Invalid or unsafe VITE_SUPABASE_ANON_KEY in .env.local/.env");
    process.exitCode = 1;
    return;
  }

  console.log("\n1. Testing Supabase Auth Health...");
  const authHealth = await req("GET", `${supabaseUrl}/auth/v1/health`, { apikey: anonKey });
  console.log("Auth Health:", authHealth.status, authHealth.data || authHealth.raw || authHealth.error);
  if (authHealth.status !== 200) process.exitCode = 1;

  console.log("\n2. Testing Unauthenticated Anon RLS Isolation on cases...");
  const casesAnon = await req("GET", `${supabaseUrl}/rest/v1/cases?select=id&limit=5`, {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
  });
  console.log("Anon cases response:", casesAnon.status, casesAnon.data || casesAnon.raw);
  const leaked = Array.isArray(casesAnon.data) && casesAnon.data.length > 0;
  if (leaked) {
    console.error("[FAIL] Anon query returned rows from cases!");
    process.exitCode = 1;
  }

  console.log("\n3. Testing Unauthenticated Edge Function Rejection (create-screening-case)...");
  const fnNoAuth = await req(
    "POST",
    `${supabaseUrl}/functions/v1/create-screening-case`,
    { apikey: anonKey, "Content-Type": "application/json" },
    JSON.stringify({ caseCode: "UNAUTH-TEST" })
  );
  console.log("Edge Function unauthenticated response:", fnNoAuth.status, fnNoAuth.data || fnNoAuth.raw);
  if (fnNoAuth.status !== 401) {
    console.error("[FAIL] Expected 401 Unauthorized on create-screening-case without user JWT");
    process.exitCode = 1;
  }
}

run();
