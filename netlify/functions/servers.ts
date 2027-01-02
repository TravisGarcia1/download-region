import type { Config } from "@netlify/functions";
import { z } from "zod";
import { CHUNKS, REGIONS, STEAM_HOST, type Region, type RegionServers } from "../../src/regions";

const DIRECTORY =
  "https://api.steampowered.com/IContentServerDirectoryService/GetServersForSteamPipe/v1/?cell_id=";
const HOSTS_PER_REGION = 3;
// A visit after a quiet spell gets the last good list at once while a fresh one loads for the next
// visitor. One failed request could hide a region, so a list with a gap is replaced sooner.
const GOOD_LIST_STALE_S = 21_600;
const PARTIAL_LIST_STALE_S = 600;

const directorySchema = z.object({
  response: z.object({
    servers: z
      .array(
        z.object({
          type: z.string(),
          cell_id: z.number().optional(),
          host: z.string(),
          weighted_load: z.number(),
        }),
      )
      .min(1),
  }),
});

export type Directory = z.infer<typeof directorySchema>;

export function pickServers(region: Region, directory: Directory): RegionServers | undefined {
  const own = directory.response.servers
    .filter((s) => s.type === "SteamCache" && s.cell_id === region.cell && STEAM_HOST.test(s.host))
    .sort((a, b) => a.weighted_load - b.weighted_load)
    .slice(0, HOSTS_PER_REGION);
  if (own.length === 0) return undefined;
  const load = Math.round(own.reduce((sum, s) => sum + s.weighted_load, 0) / own.length);
  return { cell: region.cell, name: region.name, load, hosts: own.map((s) => s.host) };
}

async function fetchRegion(region: Region): Promise<RegionServers | undefined> {
  const res = await fetch(DIRECTORY + String(region.cell), { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Steam answered ${String(res.status)}`);
  const picked = pickServers(region, directorySchema.parse(await res.json()));
  if (!picked) console.warn(`Steam listed no servers of its own for cell ${String(region.cell)}`);
  return picked;
}

type Check = "holds chunks" | "wrong answer" | "no answer";

// A missing chunk looks exactly like a real one to the browser (opaque response, no size), so a
// host that answers with a wrong status or size can't be timed. A timeout or network error from
// Netlify's server says nothing about what the visitor gets, so that host stays.
async function checkHost(host: string): Promise<Check> {
  const answers = await Promise.allSettled(
    CHUNKS.map(async (chunk) => {
      const res = await fetch(`https://${host}${chunk.path}`, {
        method: "HEAD",
        signal: AbortSignal.timeout(5000),
      });
      const length = res.headers.get("content-length");
      return res.ok && length === String(chunk.bytes)
        ? ""
        : `${String(res.status)} ${String(length)}`;
    }),
  );
  const wrong = answers.flatMap((a) => (a.status === "fulfilled" && a.value ? [a.value] : []));
  const errors = answers.flatMap((a) => (a.status === "rejected" ? [String(a.reason)] : []));
  if (wrong.length > 0) {
    console.warn(`${host} left out, wrong chunk answer: ${wrong.join(", ")}`);
    return "wrong answer";
  }
  if (errors.length > 0) {
    console.warn(`${host} kept unchecked: ${errors.join(", ")}`);
    return "no answer";
  }
  return "holds chunks";
}

async function checkRegion(region: RegionServers) {
  const checks = await Promise.all(region.hosts.map(checkHost));
  const hosts = region.hosts.filter((_, i) => checks[i] !== "wrong answer");
  return { region: { ...region, hosts }, checks };
}

export default async function handler(req: Request): Promise<Response> {
  if (new URL(req.url).search) return new Response("Not found", { status: 404 });
  const settled = await Promise.allSettled(REGIONS.map(fetchRegion));
  const failed = settled.filter((r) => r.status === "rejected");
  for (const { reason } of failed) console.warn(`Region not listed: ${String(reason)}`);
  const regions = settled.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
  if (regions.length === 0) {
    return Response.json({ error: "Steam's server list is unavailable" }, { status: 502 });
  }
  const checked = await Promise.all(regions.map(checkRegion));
  // Unless some host shows the chunks, the page ranks every region by response time alone.
  const chunksOk = checked.some((c) => c.checks.includes("holds chunks"));
  const testable = checked.flatMap((c) => (c.region.hosts.length > 0 ? [c.region] : []));
  const complete = chunksOk && failed.length === 0 && testable.length === regions.length;
  const staleFor = complete ? GOOD_LIST_STALE_S : PARTIAL_LIST_STALE_S;
  return Response.json(
    { regions: chunksOk ? testable : regions, chunksOk },
    {
      headers: {
        "Cache-Control": "public, max-age=60",
        "Netlify-CDN-Cache-Control": `public, durable, s-maxage=300, stale-while-revalidate=${String(staleFor)}`,
      },
    },
  );
}

export const config: Config = {
  path: "/api/servers",
  method: "GET",
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["ip", "domain"],
    windowSize: 60,
    windowLimit: 20,
  },
};
