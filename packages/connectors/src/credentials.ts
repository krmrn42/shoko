import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * D15: customer source tokens are AES-256-GCM encrypted. Stored as
 * `libraries.credential_ciphertext` = iv (12) | tag (16) | ciphertext, with the key id in
 * `libraries.credential_key_id`. Encrypt in web when a library is saved; decrypt only in
 * the worker. The library id is bound as additional data, so a ciphertext copied to
 * another library does not decrypt.
 */
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface EncryptionKey {
  key: Buffer;
  keyId: string;
}

export function encryptCredential(
  plaintext: string,
  libraryId: string,
  { key, keyId }: EncryptionKey,
) {
  if (key.length !== 32) throw new Error("encryption key must be 32 bytes");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(libraryId, "utf8"));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { ciphertext: Buffer.concat([iv, cipher.getAuthTag(), data]), keyId };
}

export function decryptCredential(
  ciphertext: Buffer,
  libraryId: string,
  keyId: string,
  keys: EncryptionKey[],
): string {
  const match = keys.find((k) => k.keyId === keyId);
  if (!match) throw new Error(`no encryption key with id ${keyId}`);
  // Security review I6: without a pinned tag length, GCM accepts a truncated tag (as short
  // as 4 bytes), which makes a forged ciphertext far cheaper to find. Only 16-byte tags.
  if (ciphertext.length < IV_BYTES + TAG_BYTES) throw new Error("credential ciphertext too short");
  const decipher = createDecipheriv("aes-256-gcm", match.key, ciphertext.subarray(0, IV_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(libraryId, "utf8"));
  decipher.setAuthTag(ciphertext.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(ciphertext.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
}
