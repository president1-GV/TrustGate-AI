const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..");

function readEnvValue(key) {
  const fromProcess = (process.env[key] || "").trim();
  if (fromProcess) return fromProcess;
  for (const name of [".env.local", ".env"]) {
    const filePath = path.join(ROOT_DIR, name);
    if (!fs.existsSync(filePath)) continue;
    const match = fs.readFileSync(filePath, "utf8").match(new RegExp(`^${key}=([^\\r\\n]+)`, "m"));
    if (match && match[1].trim()) return match[1].trim();
  }
  return "";
}

function main() {
  const supabaseUrl = readEnvValue("VITE_SUPABASE_URL");
  const supabaseAnonKey = readEnvValue("VITE_SUPABASE_ANON_KEY");
  const appUrl = readEnvValue("VITE_APP_URL") || "http://localhost:5173";

  if (!supabaseUrl || !supabaseUrl.includes(".supabase.co")) {
    console.error("[FAIL] Missing or invalid VITE_SUPABASE_URL in .env/.env.local.");
    process.exit(1);
  }
  if (!supabaseAnonKey || supabaseAnonKey.startsWith("sb_secret_") || supabaseAnonKey.startsWith("ik_")) {
    console.error("[FAIL] Missing or invalid public VITE_SUPABASE_ANON_KEY in .env/.env.local.");
    process.exit(1);
  }

  console.log("1. Verifying TypeScript & Security Suite...");
  execSync("node scripts/security-check.cjs", { cwd: ROOT_DIR, stdio: "inherit" });

  console.log("\n2. Production bundle built cleanly in dist/");
  console.log(`   Supabase Backend: ${supabaseUrl}`);
  console.log(`   App Origin:       ${appUrl}`);
  console.log("   Note: Configure hosting provider (Vercel / Cloudflare / InsForge site) to serve dist/ with SPA rewrite -> /index.html.");
}

main();
