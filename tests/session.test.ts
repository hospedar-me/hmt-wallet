import { createHash } from "node:crypto";
import { it, expect, vi } from "vitest";
import {
  createHmtSession,
  createHmtConfig,
  createHmtAuth,
  createHmtActions,
  createHmtCallback,
} from "../src/server";
function store() {
  const values = new Map<string, string>();
  const options: unknown[] = [];
  return {
    values,
    options,
    cookies: async () => ({
      get: (key: string) =>
        values.has(key) ? { value: values.get(key)! } : undefined,
      set: (key: string, value: string, opts: unknown) => {
        values.set(key, value);
        options.push(opts);
      },
      delete: (key: string) => {
        values.delete(key);
      },
    }),
  };
}
it("keeps OAuth state, PKCE verifier and access token in HTTP-only server cookies", async () => {
  const jar = store();
  const session = createHmtSession({
    cookies: jar.cookies,
    secureCookies: true,
  });
  await session.setHmtOAuthTransaction({
    state: "state",
    codeVerifier: "verifier",
    locale: "en",
    returnPath: "//outside.test",
  });
  expect(await session.getHmtOAuthTransaction()).toMatchObject({
    returnPath: "/",
    state: "state",
    codeVerifier: "verifier",
  });
  await session.setHmtAccessToken("secret", 300);
  expect(
    jar.options.every(
      (o: any) => o.httpOnly && o.secure && o.sameSite === "lax",
    ),
  ).toBe(true);
  await session.clearHmtSession();
  expect(await session.getHmtAccessToken()).toBeNull();
  expect(await session.getHmtOAuthTransaction()).toBeNull();
});
it("rejects an invalid OAuth state before issuing a token request", async () => {
  const jar = store();
  const session = createHmtSession({
    cookies: jar.cookies,
    secureCookies: true,
  });
  await session.setHmtOAuthTransaction({
    state: "expected",
    codeVerifier: "verifier",
    locale: "en",
    returnPath: "/",
  });
  const auth = createHmtAuth({ config: createHmtConfig({}), session });
  const request = vi.spyOn(globalThis, "fetch");
  await expect(
    auth.exchangeHmtOAuthAuthorizationCode({ code: "code", state: "wrong" }),
  ).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  request.mockRestore();
});

it("starts in the PMS browser bridge and exchanges the code once with Auth using PKCE", async () => {
  const jar = store();
  const session = createHmtSession({ cookies: jar.cookies, secureCookies: true });
  const config = createHmtConfig({
    HMT_OAUTH_CLIENT_ID: "test-wallet",
    HMT_AUTH_UI_BASE_URL: "https://pms.test",
    HMT_AUTH_BASE_URL: "https://auth.test",
    HOTEL_BASE_URL: "https://hotel.test",
  });
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const auth = createHmtAuth({ config, session, logger });
  const actions = createHmtActions({ config, session, auth, logger });
  const callback = createHmtCallback({ config, session, auth });
  const request = vi.spyOn(globalThis, "fetch").mockImplementation(vi.fn());
  try {
    expect(auth).not.toHaveProperty("createHmtOAuthAuthorization");
    const start = await actions.actionStartHmtOAuth({ locale: "en", returnPath: "/stay" });
    const bridge = new URL(start.data!.authorizationUrl);
    const transaction = (await session.getHmtOAuthTransaction())!;
    const redirectUri = "https://hotel.test/api/hmt-wallet/oauth/callback";
    expect(bridge.origin + bridge.pathname).toBe("https://pms.test/oauth/hmt-wallet");
    expect(Object.fromEntries(bridge.searchParams)).toEqual({
      intent: "wallet",
      client_id: "test-wallet",
      redirect_uri: redirectUri,
      state: transaction.state,
      code_challenge: createHash("sha256").update(transaction.codeVerifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    expect(request).not.toHaveBeenCalled();
    expect(jar.options).toHaveLength(4);
    for (const options of jar.options) {
      expect(options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
    }

    request.mockResolvedValueOnce(Response.json({
      issuer: "https://public.test",
      authorization_endpoint: "https://public.test/authorize",
      token_endpoint: "https://public.test/token",
      jwks_uri: "https://public.test/jwks",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    })).mockResolvedValueOnce(Response.json({
      access_token: "synthetic", token_type: "Bearer", expires_in: 120,
    }));
    const input = { code: "test-code", state: transaction.state, error: null };
    const result = await callback(input);
    expect(result).toMatchObject({ accessToken: "synthetic", expiresIn: 120 });
    expect(result.target.searchParams.get("status")).toBe("success");
    expect(result.target.searchParams.get("returnPath")).toBe("/stay");
    expect(await session.getHmtOAuthTransaction()).toBeNull();
    expect((await callback(input)).target.searchParams.get("status")).toBe("error");
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "https://auth.test/.well-known/openid-configuration",
      "https://auth.test/token",
    ]);
    const init = request.mock.calls[1][1]!;
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.has("Authorization")).toBe(false);
    expect(headers.get("Content-Type")).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
      grant_type: "authorization_code",
      client_id: "test-wallet",
      code: input.code,
      redirect_uri: redirectUri,
      code_verifier: transaction.codeVerifier,
    });
  } finally {
    request.mockRestore();
  }
});
