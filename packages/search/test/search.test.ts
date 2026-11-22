import { describe, expect, it } from "vitest";
import {
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  namespaceForLibrary,
} from "../src/index";
import { createMemoryTurbopuffer } from "../src/testing";

describe("namespace prefix (I5)", () => {
  it("index and search both use the configured prefix, never production's", async () => {
    const tp = createMemoryTurbopuffer();
    const embedder = createFakeEmbedder();
    const index = createLibraryIndex({ client: tp, embedder, namespacePrefix: "dev_lib_" });
    await index.upsertDocuments("lib-1", [{ sourceId: "a", path: "a.md", content: "hello\n" }]);
    expect([...tp.store.keys()]).toEqual(["dev_lib_lib-1"]);
    const search = createSearchService({
      client: tp,
      namespacePrefix: "dev_lib_",
      embedderFor: () => embedder,
    });
    expect((await search.grep("lib-1", "hello")).matches).toHaveLength(1);
    await index.deleteLibrary("lib-1");
    expect(tp.store.size).toBe(0);
  });
});

describe("namespaceForLibrary", () => {
  it("follows D12 and refuses anything that is not an id", () => {
    expect(namespaceForLibrary("4357eb61-ae69-429d-9ee9-b772db664112")).toBe(
      "lib_4357eb61-ae69-429d-9ee9-b772db664112",
    );
    expect(() => namespaceForLibrary("../other")).toThrow();
    expect(() => namespaceForLibrary("")).toThrow();
  });

  it("puts the environment's prefix in front (I5) and refuses a malformed prefix", () => {
    expect(namespaceForLibrary("abc-1", "dev_lib_")).toBe("dev_lib_abc-1");
    expect(() => namespaceForLibrary("abc-1", "../")).toThrow();
    expect(() => namespaceForLibrary("abc-1", "")).toThrow();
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
