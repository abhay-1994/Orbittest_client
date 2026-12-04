import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
// @ts-expect-error - main-process CommonJS module, no type declarations
import oauth from "../../electron/lib/oauth.cjs";

describe("base64url", () => {
  it("is url-safe and unpadded", () => {
    const out = oauth.base64url(Buffer.from([251, 255, 191]));
    expect(out).not.toMatch(/[+/=]/);
  });
});

describe("createPkce", () => {
  it("derives an S256 challenge from the verifier", () => {
    const { verifier, challenge } = oauth.createPkce();
    const expected = oauth.base64url(createHash("sha256").update(verifier).digest());
    expect(challenge).toBe(expected);
    expect(verifier.length).toBeGreaterThanOrEqual(43);
  });
});

describe("buildAuthorizeUrl", () => {
  it("includes the standard auth-code + PKCE query params", () => {
    const url = new URL(
      oauth.buildAuthorizeUrl(
        {
          authUrl: "https://idp.example.com/authorize",
          clientId: "abc",
          redirectUri: "http://localhost/callback",
          scope: "openid email"
        },
        { state: "xyz", challenge: "chal" }
      )
    );
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("abc");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost/callback");
    expect(url.searchParams.get("scope")).toBe("openid email");
    expect(url.searchParams.get("state")).toBe("xyz");
    expect(url.searchParams.get("code_challenge")).toBe("chal");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });
});

describe("normalizeToken", () => {
  it("maps token fields and derives an absolute expiry", () => {
    const before = Date.now();
    const token = oauth.normalizeToken({
      access_token: "at",
      refresh_token: "rt",
      token_type: "Bearer",
      expires_in: 3600
    });
    expect(token.accessToken).toBe("at");
    expect(token.refreshToken).toBe("rt");
    expect(token.expiresAt).toBeGreaterThanOrEqual(before + 3600 * 1000);
  });

  it("leaves expiry null when the provider omits expires_in", () => {
    expect(oauth.normalizeToken({ access_token: "at" }).expiresAt).toBeNull();
  });
});

describe("resolveConfig", () => {
  it("resolves variables in string fields only", () => {
    const out = oauth.resolveConfig({ clientId: "{{id}}", usePkce: true }, (v: string) =>
      v.replace("{{id}}", "real")
    );
    expect(out.clientId).toBe("real");
    expect(out.usePkce).toBe(true);
  });
});
