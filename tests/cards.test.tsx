// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { HmtCardsView } from "../src/components/views/HmtCardsView";
import { WalletContext } from "../src/runtime";
import { createHmtActions, createHmtAuth, createHmtConfig, createHmtSession } from "../src/server";

const card = {
  id: "a", brand: "visa", funding: "credit", last4: "1234",
  expirationMonth: 1, expirationYear: 2099, createdAt: "2026-01-01T00:00:00Z",
  lifecycle: "expired", availableTransitions: ["canceled"],
};
const canceled = { ...card, lifecycle: "canceled", availableTransitions: [] };
const conflict = { code: "conflict", message: "Card changed" };

async function mount(locale: string, ...responses: Response[]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const request = vi.fn<typeof fetch>();
  for (const response of responses) request.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", request);
  const config = createHmtConfig({ HMT_LIVE_BASE_URL: "https://hmt.test" });
  const session = createHmtSession({
    cookies: async () => ({
      get: () => ({ value: "synthetic" }), set: vi.fn(), delete: vi.fn(),
    }),
    secureCookies: true,
  });
  const auth = createHmtAuth({ config, session });
  const operations = createHmtActions({ config, session, auth });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(
    <WalletContext.Provider value={{ locale, operations, portalContainer: host }}>
      <HmtCardsView onBack={vi.fn()} />
    </WalletContext.Provider>,
  ));
  return {
    host,
    request,
    async click(text: string) {
      const target = Array.from(host.querySelectorAll("button")).find(
        (button) => button.textContent === text,
      );
      expect(target, text).toBeDefined();
      await act(async () => target!.click());
    },
    dispose() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  ["pt", "Expirado", "Cancelar cartão", "Confirmar cancelamento", "Cancelado"],
  ["en", "Expired", "Cancel card", "Confirm cancellation", "Cancelled"],
])("renders provider expiration and cancels only on confirmation in %s", async (
  locale, expired, cancel, confirm, final,
) => {
  const view = await mount(locale, Response.json([card]), Response.json(canceled));
  try {
    const row = view.host.querySelector("article")!;
    expect(row.textContent).toContain(expired);
    expect(row.querySelectorAll("button")).toHaveLength(2);
    await view.click(cancel);
    expect(view.request).toHaveBeenCalledTimes(1);
    await view.click(confirm);
    expect(view.request).toHaveBeenCalledTimes(2);
    expect(view.request.mock.calls[1][1]).toMatchObject({
      method: "PATCH", body: '{"lifecycle":"canceled"}',
    });
    expect(row.textContent).toContain(final);
    expect(row.querySelectorAll("button")).toHaveLength(1);
  } finally {
    view.dispose();
  }
});

it("uses only advertised actions, even when dates and lifecycle suggest others", async () => {
  const active = { ...card, lifecycle: "active", expirationYear: 2000 };
  const blocked = { ...card, lifecycle: "blocked", availableTransitions: ["active"] };
  const view = await mount("en", Response.json([
    { ...active, availableTransitions: ["blocked"] },
    { ...active, id: "b", availableTransitions: [] },
    { ...active, id: "c", availableTransitions: undefined },
  ]), Response.json(blocked), Response.json(active));
  try {
    expect(view.host.textContent).not.toContain("Cancel card");
    const rows = view.host.querySelectorAll("article");
    expect(rows[0].textContent).toContain("Active");
    expect(rows[1].querySelectorAll("button")).toHaveLength(1);
    expect(rows[2].querySelectorAll("button")).toHaveLength(1);
    await view.click("Block");
    expect(rows[0].textContent).toContain("Blocked");
    expect(rows[0].textContent).not.toContain("Cancel card");
    await view.click("Reactivate");
    expect(rows[0].textContent).toContain("Cancel card");
    expect(view.request.mock.calls.slice(1).map(([, init]) => init?.body))
      .toEqual(['{"lifecycle":"blocked"}', '{"lifecycle":"active"}']);
  } finally {
    view.dispose();
  }
});

it.each([true, false])("rereads once on 409 and drops stale actions (read succeeds %s)", async (success) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const view = await mount(
    "en",
    Response.json([{ ...card, lifecycle: "active", availableTransitions: ["blocked"] }]),
    Response.json(conflict, { status: 409 }),
    success ? Response.json([card]) : Response.json(
      { code: "unavailable", message: "Read failed" }, { status: 503 },
    ),
  );
  try {
    await view.click("Block");
    expect(view.request.mock.calls.map(([, init]) => init?.method))
      .toEqual(["GET", "PATCH", "GET"]);
    expect(view.host.querySelector("[role=alert]")?.textContent)
      .toBe(success ? "Card changed" : "Read failed");
    expect(view.host.textContent).not.toContain("Block");
    expect(view.host.textContent).toContain("Refresh cards");
    if (success) {
      expect(view.host.textContent).toContain("Expired");
      expect(view.host.textContent).toContain("Cancel card");
    } else {
      expect(view.host.querySelector("article")).toBeNull();
    }
  } finally {
    view.dispose();
  }
});

it("refreshes the row from authenticated detail without copying card secrets", async () => {
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  const view = await mount(
    "en",
    Response.json([{ ...card, lifecycle: "active", availableTransitions: ["blocked"] }]),
    Response.json({ ...card, number: null, securityCode: "synthetic" }),
  );
  try {
    const row = view.host.querySelector("article")!;
    await act(async () => row.querySelector("button")!.click());
    expect(row.textContent).toContain("Expired");
    expect(row.textContent).toContain("Cancel card");
    expect(row.textContent).not.toContain("Block");
    expect(row.textContent).not.toContain("synthetic");
  } finally {
    view.dispose();
  }
});
