import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { schema, type Database } from "@shoko/db";
import { API_KEY_PREFIX } from "./constants";

/**
 * Agent API keys (research 3.1): `shk_` + 32 base62 characters. Only an HMAC-SHA-256
 * with a server pepper is stored. The plaintext is returned once, at creation.
 */

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BODY_LENGTH = 32;
const API_KEY_PATTERN = new RegExp(`^${API_KEY_PREFIX}[0-9A-Za-z]{${BODY_LENGTH}}$`);

function randomBase62(length: number): string {
  let out = "";
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      // 248 = 62 * 4: reject the tail to avoid modulo bias.
      if (byte < 248 && out.length < length) out += BASE62[byte % 62];
    }
  }
  return out;
}

export function isApiKeyFormat(value: string): boolean {
  return API_KEY_PATTERN.test(value);
}

export function hashApiKey(key: string, pepper: string): string {
  return createHmac("sha256", pepper).update(key).digest("hex");
}

export function apiKeyHashesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export interface GeneratedApiKey {
  /** Show this once. Never store or log it. */
  key: string;
  keyHash: string;
  start: string;
  last4: string;
}

export function generateApiKey(pepper: string): GeneratedApiKey {
  const key = `${API_KEY_PREFIX}${randomBase62(BODY_LENGTH)}`;
  return {
    key,
    keyHash: hashApiKey(key, pepper),
    start: key.slice(0, API_KEY_PREFIX.length + 4),
    last4: key.slice(-4),
  };
}

export interface CreateAgentApiKeyInput {
  organizationId: string;
  agentIdentityId: string;
  name?: string;
  createdByUserId?: string;
  expiresAt?: Date;
}

/**
 * Create a key for an agent identity. The composite foreign key rejects an agent from
 * another organization. Returns the stored row and the plaintext key (shown once).
 */
export async function createAgentApiKey(
  db: Database,
  pepper: string,
  input: CreateAgentApiKeyInput,
) {
  const generated = generateApiKey(pepper);
  const [row] = await db
    .insert(schema.agentApiKeys)
    .values({
      organizationId: input.organizationId,
      agentIdentityId: input.agentIdentityId,
      name: input.name,
      createdByUserId: input.createdByUserId,
      expiresAt: input.expiresAt,
      keyHash: generated.keyHash,
      start: generated.start,
      last4: generated.last4,
    })
    .returning();
  return { key: generated.key, record: row! };
}
