const dns = require("dns").promises;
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

const TARGET_HOST = "trustgate-ai-ten.vercel.app";
const SUPABASE_URL = (readEnvValue("VITE_SUPABASE_URL") || "https://alpqjoebpzvllhjfbfqo.supabase.co").replace(/\/+$/, "");
const SUPABASE_ANON_KEY = readEnvValue("VITE_SUPABASE_ANON_KEY");

function httpCheck(urlStr, headers = {}) {
  return new Promise((resolve) => {
    const req = https.get(urlStr, { headers }, (res) => {
      resolve({ status: res.statusCode });
      res.resume();
    });
    req.on("error", (err) => resolve({ error: err.message }));
  });
}

async function check() {
  console.log("--- DNS & Backend Deployment Diagnostics ---");
  try {
    const addrs = await dns.lookup(TARGET_HOST, { all: true });
    console.log(`[PASS] ${TARGET_HOST} DNS resolved:`, addrs);
  } catch (err) {
    console.log(`[BLOCKED] ${TARGET_HOST} DNS resolution failed (${err.code || err.message})`);
  }

  const siteRes = await httpCheck(`https://${TARGET_HOST}/`);
  console.log(`HTTPS GET https://${TARGET_HOST}/ ->`, siteRes);

  const healthHeaders = SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY } : {};
  const sbRes = await httpCheck(`${SUPABASE_URL}/auth/v1/health`, healthHeaders);
  console.log(`Supabase Auth Health (${SUPABASE_URL}/auth/v1/health) ->`, sbRes);
}

check();
