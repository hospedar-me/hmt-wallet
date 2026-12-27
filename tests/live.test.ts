import { afterEach, expect, expectTypeOf, it, vi } from "vitest";
import {
  createHmtActions,
  createHmtAuth,
  createHmtConfig,
  createHmtLiveClient,
  createHmtSession,
} from "../src/server";
import type { HmtUpdateLiveCardRequest } from "../src/types";

afterEach(() => vi.unstubAllGlobals());

const baseUrl = "https://hmt.test";
function setup() {
  const config = createHmtConfig({ HMT_LIVE_BASE_URL: baseUrl });
  const session = createHmtSession({
    cookies: async () => ({
      get: () => ({ value: "synthetic" }),
      set: vi.fn(),
      delete: vi.fn(),
    }),
    secureCookies: true,
  });
  const auth = createHmtAuth({ config, session });
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);
  return { request, actions: createHmtActions({ config, session, auth }) };
}

it("passes through provider state and actions on create, list, detail and PATCH", async () => {
  const { request, actions } = setup();
  const input = { brand: "visa", funding: "credit" } as const;
  const fields = { ...input, id: "a", expirationMonth: 4, expirationYear: 2026 };
  const created = {
    ...fields,
    number: "synthetic",
    securityCode: "synthetic",
    lifecycle: "active",
    availableTransitions: ["blocked", "canceled"],
  };
  const expired = {
    ...fields,
    last4: "1234",
    createdAt: "2023-04-01T00:00:00Z",
    lifecycle: "expired",
    availableTransitions: ["canceled"],
  };
  const detail = { ...expired, number: null, securityCode: null };
  const canceled = { ...expired, lifecycle: "canceled", availableTransitions: [] };
  for (const data of [created, [expired], detail, canceled]) {
    request.mockResolvedValueOnce(Response.json(data));
  }

  expect(await actions.actionCreateHmtCard(input)).toEqual({ data: created });
  expect(await actions.actionListHmtCards()).toEqual({ data: [expired] });
  expect(await actions.actionGetHmtCard("a")).toEqual({ data: detail });
  expect(await actions.actionUpdateHmtCard("a", { lifecycle: "canceled" }))
    .toEqual({ data: canceled });
  const cards = baseUrl + "/v1/me/payer/cards";
  expect(request.mock.calls.map(([url, init]) => [url, init?.method, init?.body]))
    .toEqual([
      [cards, "POST", JSON.stringify(input)],
      [cards, "GET", undefined],
      [cards + "/a", "GET", undefined],
      [cards + "/a", "PATCH", '{"lifecycle":"canceled"}'],
    ]);
});

it.each(["expired", "unknown"])("refuses %s before PATCH on both entry points", async (lifecycle) => {
  const { request, actions } = setup();
  const client = createHmtLiveClient({ baseUrl, accessToken: "synthetic" });
  expectTypeOf<HmtUpdateLiveCardRequest["lifecycle"]>().toEqualTypeOf<
    "active" | "blocked" | "canceled"
  >();
  const invalid = { lifecycle } as HmtUpdateLiveCardRequest;
  const error = { code: "invalid_input", status: 400 };
  await expect(client.updateCard("a", invalid)).rejects.toMatchObject(error);
  expect(await actions.actionUpdateHmtCard("a", invalid)).toMatchObject({ error });
  expect(request).not.toHaveBeenCalled();
});

it("leaves PAYER identity, balance and Pix outcome to HMT", async () => {
  const { request, actions } = setup();
  const payer = {
    providerAccountId: "provider-assigned",
    status: "active",
    createdAt: "2026-01-01T00:00:00Z",
  };
  const balance = { pendingInCents: 31, availableInCents: 92 };
  const pix = {
    id: "pix",
    providerAccountId: payer.providerAccountId,
    flowKind: "pix",
    status: "failed",
    amountInCents: 95,
    externalReference: "synthetic",
    failureReason: "insufficient_funds",
    createdAt: payer.createdAt,
  };
  for (const data of [payer, balance, pix]) {
    request.mockResolvedValueOnce(Response.json(data));
  }
  expect(await actions.actionGetHmtPayer()).toEqual({ data: payer });
  expect(await actions.actionGetHmtBalance()).toEqual({ data: balance });
  expect(await actions.actionPayHmtPix({ pixCode: "test" })).toEqual({ data: pix });
  const path = baseUrl + "/v1/me/payer";
  expect(request.mock.calls.map(([url, init]) => [url, init?.method, init?.body]))
    .toEqual([
      [path, "GET", undefined],
      [path + "/balance", "GET", undefined],
      [path + "/pix/pay", "POST", '{"pixCode":"test"}'],
    ]);
});
