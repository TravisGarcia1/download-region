export interface Region {
  cell: number;
  name: string;
}

// Steam's Download Region menu lists many more names, but as of 2026-12-17 only these
// cell ids have their own SteamCache servers. Madrid (40) is left out because Steam
// currently answers it with Paris servers.
export const REGIONS: readonly Region[] = [
  { cell: 1, name: "US - Chicago" },
  { cell: 31, name: "US - Seattle" },
  { cell: 64, name: "US - Los Angeles" },
  { cell: 65, name: "US - Dallas" },
  { cell: 50, name: "US - Atlanta" },
  { cell: 63, name: "US - Washington DC" },
  { cell: 25, name: "Brazil - Sao Paulo" },
  { cell: 4, name: "UK - London" },
  { cell: 14, name: "France - Paris" },
  { cell: 15, name: "Netherlands - Amsterdam" },
  { cell: 5, name: "Germany - Frankfurt" },
  { cell: 92, name: "Austria - Vienna" },
  { cell: 38, name: "Poland - Warsaw" },
  { cell: 66, name: "Sweden - Stockholm" },
  { cell: 32, name: "Japan - Tokyo" },
  { cell: 33, name: "Hong Kong" },
  { cell: 35, name: "Singapore" },
  { cell: 52, name: "Australia - Sydney" },
];

export const STEAM_HOST = /^cache\d{1,3}-[a-z]{3}\d\.steamcontent\.com$/;

export interface RegionServers {
  cell: number;
  name: string;
  load: number;
  hosts: string[];
}

// Public game-content chunks Steam serves without a login. Every cache holds the same bytes, so
// their sizes are known up front even though the browser can't read the opaque response.
export const CHUNKS: readonly { path: string; bytes: number }[] = [
  { path: "/depot/363971/chunk/2ec3626658d13a51f3d8c2ba647815c2b9c846e1", bytes: 235_856 },
  { path: "/depot/363971/chunk/6701fe71974b73c6c6ab396b396cb6a5816ca8f3", bytes: 229_792 },
];
