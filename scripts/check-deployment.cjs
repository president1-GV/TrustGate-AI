const dns = require("dns").promises;
const https = require("https");

const TARGET_HOST = "i8yy29ec.insforge.site";
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || "https://alpqjoebpzvllhjfbfqo.supabase.co";

function httpCheck(urlStr) {
  return new Promise((resolve) => {
    const req = https.get(urlStr, (res) => {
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

  const sbRes = await httpCheck(`${SUPABASE_URL}/auth/v1/health`);
  console.log(`Supabase Auth Health (${SUPABASE_URL}/auth/v1/health) ->`, sbRes);
}

check();
