import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    // Uses DIRECT_URL (session-mode pooler on port 5432) for migrations,
    // falling back to DATABASE_URL (transaction-mode pooler on port 6543).
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "",
  },
});
