import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * D15: customer source tokens are AES-256-GCM encrypted. Stored as
 * `libraries.credential_ciphertext` = iv (12) | tag (16) | ciphertext, with the key id in
 * `libraries.credential_key_id`. Encrypt in web when a library is saved; decrypt only in
 * the worker. The library id is bound as additional data, so a ciphertext copied to
 * another library does not decrypt.
 */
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
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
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
  const decipher = createDecipheriv("aes-256-gcm", match.key, ciphertext.subarray(0, 12));
  decipher.setAAD(Buffer.from(libraryId, "utf8"));
  decipher.setAuthTag(ciphertext.subarray(12, 28));
  return Buffer.concat([decipher.update(ciphertext.subarray(28)), decipher.final()]).toString(
    "utf8",
  );
}
