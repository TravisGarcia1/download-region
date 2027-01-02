import { z } from "zod/mini";
import type { RegionServers } from "./regions";
import { STEAM_HOST } from "./regions";

const schema = z.object({
  chunksOk: z.boolean(),
  regions: z.array(
    z.object({
      cell: z.number(),
      name: z.string(),
      load: z.number(),
      hosts: z.array(z.string().check(z.regex(STEAM_HOST))),
    }),
  ),
});

export interface ServerList {
  regions: RegionServers[];
  chunksOk: boolean;
}

export async function loadServers(signal: AbortSignal): Promise<ServerList> {
  const res = await fetch("/api/servers", { signal });
  if (!res.ok) throw new Error(`Server list returned ${String(res.status)}`);
  return schema.parse(await res.json());
}
