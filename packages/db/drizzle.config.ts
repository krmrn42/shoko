import { defineConfig } from "drizzle-kit";
import { loadLocalEnvFiles } from "@shoko/config";

loadLocalEnvFiles();

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://shoko:shoko@localhost:55432/shoko",
  },
  strict: true,
  verbose: true,
});
