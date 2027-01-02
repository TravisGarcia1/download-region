import { afterEach, describe, expect, it, vi } from "vitest";
import { CHUNKS, REGIONS } from "../src/regions";
import handler, { config, pickServers, type Directory } from "../netlify/functions/servers";

const server = (host: string, cell: number | undefined, load: number, type = "SteamCache") => ({
  type,
  cell_id: cell,
  host,
  weighted_load: load,
});

const directory = (servers: Directory["response"]["servers"]): Directory => ({
  response: { servers },
});

describe("pickServers", () => {
  const chicago = { cell: 1, name: "US - Chicago" };

  it("keeps the region's own least-loaded caches", () => {
    const picked = pickServers(
      chicago,
      directory([
        server("cache1-ord1.steamcontent.com", 1, 80),
        server("cache2-ord1.steamcontent.com", 1, 40),
        server("cache3-sea1.steamcontent.com", 31, 10),
        server("google2.cdn.steampipe.steamcontent.com", undefined, 1, "CDN"),
      ]),
    );
    expect(picked).toEqual({
      cell: 1,
      name: "US - Chicago",
      load: 60,
      hosts: ["cache2-ord1.steamcontent.com", "cache1-ord1.steamcontent.com"],
    });
  });

  it("drops hosts outside the steamcontent allowlist", () => {
    const picked = pickServers(
      chicago,
      directory([
        server("cache1-ord1.evil.example", 1, 1),
        server("cache1-ord1.steamcontent.com", 1, 9),
      ]),
    );
    expect(picked?.hosts).toEqual(["cache1-ord1.steamcontent.com"]);
  });

  it("keeps caches named after the internet exchange that hosts them", () => {
    const minneapolis = { cell: 76, name: "US - Minneapolis" };
    const picked = pickServers(
      minneapolis,
      directory([
        server("cache1-msp-mice.steamcontent.com", 76, 70),
        server("cache1-msp-mice.steamcontent.com.evil.example", 76, 1),
      ]),
    );
    expect(picked?.hosts).toEqual(["cache1-msp-mice.steamcontent.com"]);
  });

  it("returns nothing when the region has no servers of its own", () => {
    expect(
      pickServers(chicago, directory([server("cache1-par1.steamcontent.com", 14, 5)])),
    ).toBeUndefined();
  });
});

const request = (query = "") => new Request(`https://downloadregion.com/api/servers${query}`);

const letter = (n: number) => String.fromCharCode(97 + (Math.floor(n) % 26));
const hostFor = (cell: number) =>
  `cache1-${letter(cell / 676)}${letter(cell / 26)}${letter(cell)}1.steamcontent.com`;

function steam(chunkLength: (path: string, host: string) => string | null) {
  return vi.fn((url: string, init?: RequestInit) => {
    const parsed = new URL(url);
    if (init?.method === "HEAD") {
      const length = chunkLength(parsed.pathname, parsed.hostname);
      return Promise.resolve(
        new Response(null, {
          status: length === null ? 404 : 200,
          headers: length === null ? {} : { "content-length": length },
        }),
      );
    }
    const cell = Number(parsed.searchParams.get("cell_id"));
    return Promise.resolve(Response.json(directory([server(hostFor(cell), cell, 50)])));
  });
}

const realSize = (path: string) => String(CHUNKS.find((c) => c.path === path)?.bytes ?? 0);

describe("handler", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("answers 502 when Steam is unreachable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect((await handler(request())).status).toBe(502);
  });

  it("ignores malformed Steam responses", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ nope: true })));
    expect((await handler(request())).status).toBe(502);
  });

  it("refuses query strings so callers can't bypass the CDN cache", async () => {
    const fetchSpy = steam(realSize);
    vi.stubGlobal("fetch", fetchSpy);
    expect((await handler(request("?x=1"))).status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns cacheable regions and confirms the test chunks exist", async () => {
    vi.stubGlobal("fetch", steam(realSize));
    const res = await handler(request());
    const body = (await res.json()) as { regions: unknown[]; chunksOk: boolean };
    expect(res.status).toBe(200);
    expect(body.regions).toHaveLength(REGIONS.length);
    expect(body.chunksOk).toBe(true);
    expect(res.headers.get("Netlify-CDN-Cache-Control")).toContain("s-maxage=300");
    expect(res.headers.get("Netlify-CDN-Cache-Control")).toContain("stale-while-revalidate=21600");
  });

  it.each([
    ["Steam fails to answer", new Response(null, { status: 503 }), undefined],
    ["Steam lists no servers at all", Response.json(directory([])), undefined],
    ["its servers fail the chunk check", undefined, new Response(null, { status: 503 })],
  ])("keeps a list without a region only briefly when %s", async (_, listing, check) => {
    const [gone] = REGIONS;
    if (!gone) throw new Error("no regions");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const answers = steam(realSize);
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (listing && url.endsWith(`cell_id=${String(gone.cell)}`))
          return Promise.resolve(listing);
        if (check && new URL(url).hostname === hostFor(gone.cell)) return Promise.resolve(check);
        return answers(url, init);
      }),
    );
    const res = await handler(request());
    const body = (await res.json()) as { regions: unknown[] };
    expect(body.regions).toHaveLength(REGIONS.length - 1);
    expect(res.headers.get("Netlify-CDN-Cache-Control")).toContain("stale-while-revalidate=600");
  });

  it("leaves out regions whose servers lack the test chunks", async () => {
    const [missing] = REGIONS;
    if (!missing) throw new Error("no regions");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      steam((path, host) => (host === hostFor(missing.cell) ? null : realSize(path))),
    );
    const body = (await (await handler(request())).json()) as {
      regions: { cell: number }[];
      chunksOk: boolean;
    };
    expect(body.chunksOk).toBe(true);
    expect(body.regions).toHaveLength(REGIONS.length - 1);
    expect(body.regions.map((r) => r.cell)).not.toContain(missing.cell);
    expect(warn).toHaveBeenCalledWith(
      `${hostFor(missing.cell)} left out, wrong chunk answer: 404 null, 404 null`,
    );
  });

  it("keeps a host that doesn't answer in time, since the visitor may still reach it", async () => {
    const [slow] = REGIONS;
    if (!slow) throw new Error("no regions");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const answers = steam(realSize);
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) =>
        init?.method === "HEAD" && new URL(url).hostname === hostFor(slow.cell)
          ? Promise.reject(
              new DOMException("The operation was aborted due to timeout", "TimeoutError"),
            )
          : answers(url, init),
      ),
    );
    const body = (await (await handler(request())).json()) as {
      regions: { cell: number }[];
      chunksOk: boolean;
    };
    expect(body.chunksOk).toBe(true);
    expect(body.regions).toHaveLength(REGIONS.length);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`${hostFor(slow.cell)} kept unchecked`),
    );
  });

  it("ranks by response time alone when no host can be checked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const answers = steam(realSize);
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) =>
        init?.method === "HEAD"
          ? Promise.reject(new TypeError("fetch failed"))
          : answers(url, init),
      ),
    );
    const body = (await (await handler(request())).json()) as {
      regions: unknown[];
      chunksOk: boolean;
    };
    expect(body.chunksOk).toBe(false);
    expect(body.regions).toHaveLength(REGIONS.length);
  });

  it("flags missing or resized test chunks", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      steam(() => null),
    );
    expect(((await (await handler(request())).json()) as { chunksOk: boolean }).chunksOk).toBe(
      false,
    );
    vi.stubGlobal(
      "fetch",
      steam(() => "92"),
    );
    expect(((await (await handler(request())).json()) as { chunksOk: boolean }).chunksOk).toBe(
      false,
    );
  });

  it("is rate limited per visitor", () => {
    expect(config.rateLimit).toMatchObject({ aggregateBy: ["ip", "domain"] });
  });
});
