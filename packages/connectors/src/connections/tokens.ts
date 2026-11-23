import { decryptCredential, encryptCredential, type EncryptionKey } from "../credentials";

/**
 * D25, issue #30: a connection's tokens at rest. AES-256-GCM under `TOKEN_ENCRYPTION_KEY`
 * (D15), with the connection id and the token's kind as additional authenticated data: a
 * ciphertext copied to another connection's row does not decrypt, and neither does a
 * refresh token moved into the access column (or the reverse). The key id is stored beside
 * the ciphertexts so the key can rotate.
 */
export type TokenKind = "access" | "refresh";

const aad = (connectionId: string, kind: TokenKind) => `connection:${connectionId}:${kind}`;

export function sealToken(
  token: string,
  connectionId: string,
  kind: TokenKind,
  key: EncryptionKey,
): Buffer {
  return encryptCredential(token, aad(connectionId, kind), key).ciphertext;
}

/** Throws when the ciphertext was not sealed for this connection and kind, or was altered. */
export function openToken(
  ciphertext: Buffer,
  connectionId: string,
  kind: TokenKind,
  keyId: string,
  keys: EncryptionKey[],
): string {
  return decryptCredential(ciphertext, aad(connectionId, kind), keyId, keys);
}
