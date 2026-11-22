import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptCredential, encryptCredential } from "../src/index";

const k1 = { key: randomBytes(32), keyId: "k1" };
const k2 = { key: randomBytes(32), keyId: "k2" };

describe("credential encryption (D15)", () => {
  it("round-trips with the recorded key id", () => {
    const { ciphertext, keyId } = encryptCredential("ghp_secret", "lib-1", k1);
    expect(keyId).toBe("k1");
    expect(ciphertext.includes(Buffer.from("ghp_secret"))).toBe(false);
    expect(decryptCredential(ciphertext, "lib-1", keyId, [k2, k1])).toBe("ghp_secret");
  });

  it("refuses another library's ciphertext, tampering, and unknown keys", () => {
    const { ciphertext } = encryptCredential("ghp_secret", "lib-1", k1);
    expect(() => decryptCredential(ciphertext, "lib-2", "k1", [k1])).toThrow();
    const tampered = Buffer.from(ciphertext);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => decryptCredential(tampered, "lib-1", "k1", [k1])).toThrow();
    expect(() => decryptCredential(ciphertext, "lib-1", "k9", [k1])).toThrow(/k9/);
  });

  it("refuses a truncated authentication tag (security review I6)", () => {
    // An empty plaintext leaves iv | tag. Cut the tag to its first 4 bytes: without a
    // pinned tag length, GCM verifies the short tag and decryption "succeeds".
    const { ciphertext } = encryptCredential("", "lib-1", k1);
    expect(decryptCredential(ciphertext, "lib-1", "k1", [k1])).toBe("");
    for (const tagBytes of [4, 8, 12, 15]) {
      const truncated = ciphertext.subarray(0, 12 + tagBytes);
      expect(() => decryptCredential(truncated, "lib-1", "k1", [k1])).toThrow();
    }
    // A 16-byte tag followed by data is the only accepted layout.
    const { ciphertext: full } = encryptCredential("token", "lib-1", k1);
    expect(() => decryptCredential(full.subarray(0, 27), "lib-1", "k1", [k1])).toThrow();
  });
});
