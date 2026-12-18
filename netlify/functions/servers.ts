import type { Config } from "@netlify/functions";
import { z } from "zod";
import { CHUNKS, REGIONS, STEAM_HOST, type Region, type RegionServers } from "../../src/regions";

const DIRECTORY =
  "https://api.steampowered.com/IContentServerDirectoryService/GetServersForSteamPipe/v1/?cell_id=";
const HOSTS_PER_REGION = 3;

const directorySchema = z.object({
  response: z.object({
    servers: z.array(
      z.object({
        type: z.string(),
        cell_id: z.number().optional(),
        host: z.string(),
        weighted_load: z.number(),
      }),
    ),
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
  if (!res.ok) return undefined;
  const parsed = directorySchema.safeParse(await res.json());
  return parsed.success ? pickServers(region, parsed.data) : undefined;
}

// A missing chunk looks exactly like a real one to the browser (opaque response, no size), so
// every host has to show it holds the known chunks before the page times downloads from it.
async function holdsChunks(host: string): Promise<boolean> {
  const checks = await Promise.allSettled(
    CHUNKS.map(async (chunk) => {
      const res = await fetch(`https://${host}${chunk.path}`, {
        method: "HEAD",
        signal: AbortSignal.timeout(5000),
      });
      return res.ok && res.headers.get("content-length") === String(chunk.bytes);
    }),
  );
  return checks.every((c) => c.status === "fulfilled" && c.value);
}

async function keepCheckedHosts(region: RegionServers): Promise<RegionServers> {
  const checked = await Promise.all(region.hosts.map(holdsChunks));
  return { ...region, hosts: region.hosts.filter((_, i) => checked[i]) };
}

export default async function handler(req: Request): Promise<Response> {
  if (new URL(req.url).search) return new Response("Not found", { status: 404 });
  const settled = await Promise.allSettled(REGIONS.map(fetchRegion));
  const regions = settled.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
  if (regions.length === 0) {
    return Response.json({ error: "Steam's server list is unavailable" }, { status: 502 });
  }
  const testable = (await Promise.all(regions.map(keepCheckedHosts))).filter(
    (r) => r.hosts.length > 0,
  );
  // If no host shows the chunks, the page ranks every region by response time alone.
  const chunksOk = testable.length > 0;
  return Response.json(
    { regions: chunksOk ? testable : regions, chunksOk },
    {
      headers: {
        "Cache-Control": "public, max-age=60",
        "Netlify-CDN-Cache-Control": "public, durable, s-maxage=300, stale-while-revalidate=600",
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
