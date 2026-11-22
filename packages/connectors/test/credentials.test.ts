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
});
