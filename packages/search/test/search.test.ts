import { describe, expect, it } from "vitest";
import { createFakeEmbedder, namespaceForLibrary } from "../src/index";

describe("namespaceForLibrary", () => {
  it("follows D12 and refuses anything that is not an id", () => {
    expect(namespaceForLibrary("4357eb61-ae69-429d-9ee9-b772db664112")).toBe(
      "lib_4357eb61-ae69-429d-9ee9-b772db664112",
    );
    expect(() => namespaceForLibrary("../other")).toThrow();
    expect(() => namespaceForLibrary("")).toThrow();
  });
});

describe("fake embedder", () => {
  it("is deterministic, 512-dimensional and unit length", async () => {
    const e = createFakeEmbedder();
    const [a, b, c] = await e.embed(["hello", "hello", "world"], "document");
    expect(a).toHaveLength(512);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(Math.hypot(...a!)).toBeCloseTo(1, 6);
  });
});
