import steam from "../shared/steam.json" with { type: "json" };

export const SPEED_REGIONS = 3;

export interface Region {
  cell: number;
  name: string;
}

// Steam's Download Region menu lists many more names, but as of 2026-12-18 only these cell ids
// have SteamCache servers of their own. Madrid (40) is left out because Steam answers it with
// Paris or Frankfurt servers. Steam lists the Minneapolis (76) and United Arab Emirates (127)
// servers only to some networks; asked from elsewhere, those cells get other regions' servers.
// Names match Steam's menu.
export const REGIONS: readonly Region[] = steam.regions;

// Steam names its own caches like cache4-ord1. Caches hosted at an internet exchange, like
// cache1-msp-mice, carry the exchange's name instead of a number.
export const STEAM_HOST = /^cache\d{1,3}-[a-z]{3}(\d|-[a-z]{2,10})\.steamcontent\.com$/;

export interface RegionServers {
  cell: number;
  name: string;
  load: number;
  hosts: string[];
}

// Public game-content chunks Steam serves without a login. Every cache holds the same bytes, so
// their sizes are known up front even though the browser can't read the opaque response.
export const CHUNKS: readonly { path: string; bytes: number }[] = steam.chunks;
