// Create .env.local from .env.example with fresh random secrets for local development.
// Refuses to overwrite an existing .env.local. Shoko never reads .env.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

if (existsSync(".env.local")) {
  console.error(".env.local already exists; delete it first if you want a new one.");
  process.exit(1);
}
const secret = () => randomBytes(32).toString("base64");
const values = {
  BETTER_AUTH_SECRET: secret(),
  API_KEY_PEPPER: secret(),
  TOKEN_ENCRYPTION_KEY: secret(),
  WORKER_SHARED_SECRET: randomBytes(24).toString("hex"),
};
const out = readFileSync(".env.example", "utf8").replace(/^([A-Z_]+)=$/gm, (line, key) =>
  key in values ? `${key}=${values[key]}` : line,
);
writeFileSync(".env.local", out, { mode: 0o600 });
console.log("Wrote .env.local with new local secrets.");
