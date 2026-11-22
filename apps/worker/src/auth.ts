import { timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Config } from "@shoko/config";

/**
 * Who may call the worker:
 * - Production (D14): Cloud Tasks / Cloud Scheduler with a Google-signed OIDC token for
 *   the configured service account, audience = the worker URL.
 * - Local dev and CI: `Authorization: Bearer <WORKER_SHARED_SECRET>` from the web app.
 */
const googleJwks = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export async function isAuthorizedWorkerCall(
  config: Config,
  authorization: string | undefined,
): Promise<boolean> {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
  if (!token) return false;

  if (config.worker.sharedSecret && safeEqual(token, config.worker.sharedSecret)) return true;

  if (config.cloudTasks) {
    try {
      const { payload } = await jwtVerify(token, googleJwks, {
        issuer: ["https://accounts.google.com", "accounts.google.com"],
        audience: config.worker.oidcAudience,
      });
      return payload.email === config.cloudTasks.serviceAccount && payload.email_verified === true;
    } catch {
      return false;
    }
  }
  return false;
}
