import { describe, expect, it } from "vitest";
import { describeScopes, hostOf, toQueryString } from "../lib/oauth";

describe("toQueryString", () => {
  it("keeps repeated keys so Better Auth's signed query survives a round trip", () => {
    const qs = toQueryString({ client_id: "c", ba_param: ["ba_iat", "client_id"], sig: "a+b=" });
    expect(qs).toBe("client_id=c&ba_param=ba_iat&ba_param=client_id&sig=a%2Bb%3D");
    expect(new URLSearchParams(qs).getAll("ba_param")).toEqual(["ba_iat", "client_id"]);
  });
});

describe("consent helpers", () => {
  it("describes scopes in plain words and names only http(s) hosts", () => {
    expect(describeScopes("libraries:read offline_access")).toEqual([
      "Search and read the libraries you can access",
      "Stay connected until you revoke access",
    ]);
    expect(hostOf("https://claude.ai/oauth/claude-code-client-metadata")).toBe("claude.ai");
    expect(hostOf("opaque-dcr-id")).toBeNull();
    expect(hostOf("javascript:alert(1)")).toBeNull();
  });
});
