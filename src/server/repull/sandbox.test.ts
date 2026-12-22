import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function preview(marked = true, header = true, isDemo = true) {
  vi.stubEnv("REPULL_API_KEY", "sk_test_sandbox");
  const { sandboxPreview } = await import("./sandbox.ts");
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    requests.push(init.method + " " + pathname);
    if (pathname === "/v1/sandbox") return Response.json({ data: { workspaceId: "123", isDemo } });
    expect(new Headers(init.headers).get("X-Workspace-Id")).toBe("123");
    expect(searchParams.get("platform")).toBe("booking");
    expect(searchParams.get("limit")).toBe("5");
    expect(searchParams.has("cursor")).toBe(false);
    const more = true;
    const data = pathname === "/v1/listings" ? [{ id: "5", name: "Test" }] :
      [{ id: more ? "1" : "2", listingId: "5", platform: "booking", checkIn: "2027-01-01", checkOut: "2027-01-02",
        status: "confirmed", primaryGuest: { phone: "private" }, guestName: "private" }];
    return Response.json({ isDemo: marked, data, pagination: { hasMore: more, nextCursor: more ? "next" : null } },
      { headers: header ? { "X-Repull-Demo": "true" } : {} });
  });
  return { result: await sandboxPreview(), requests };
}

it("liest nur den Demo-Workspace und gibt keine Gästedaten oder Schlüssel zurück", async () => {
  const { result, requests } = await preview();
  expect(requests).toEqual(["POST /v1/sandbox", "GET /v1/reservations"]);
  expect(result.reservations).toHaveLength(1);
  expect(JSON.stringify(result)).not.toMatch(/private|sk_test_sandbox/);
});

it.each([[false, true, true], [true, false, true], [true, true, false]] as const)(
  "blockiert unbestätigte Demodaten (Body %s, Header %s, Workspace %s)", async (body, header, workspace) => {
    await expect(preview(body, header, workspace)).rejects.toThrow(/Sandbox|Demodaten/);
  },
);
