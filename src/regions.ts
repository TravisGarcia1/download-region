import steam from "../shared/steam.json" with { type: "json" };

export const SPEED_REGIONS = 3;

export interface Region {
  cell: number;
  name: string;
}

// Steam's Download Region menu lists many more names, but as of 2026-12-17 only these
// cell ids have their own SteamCache servers. Madrid (40) is left out because Steam
// currently answers it with Paris servers.
export const REGIONS: readonly Region[] = steam.regions;

export const STEAM_HOST = /^cache\d{1,3}-[a-z]{3}\d\.steamcontent\.com$/;

export interface RegionServers {
  cell: number;
  name: string;
  load: number;
  hosts: string[];
}

// Public game-content chunks Steam serves without a login. Every cache holds the same bytes, so
// their sizes are known up front even though the browser can't read the opaque response.
export const CHUNKS: readonly { path: string; bytes: number }[] = steam.chunks;
