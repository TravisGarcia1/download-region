import { median, type RegionResult } from "./rank";
import { CHUNKS, type RegionServers } from "./regions";

const PING_SAMPLES = 4;
const PING_CONCURRENCY = 3;
const REQUEST_TIMEOUT_MS = 5000;
export const SPEED_REGIONS = 3;
const SPEED_WORKERS = 6;
const SPEED_MS = 3000;
// Keeps a full run under the 75 MB the page promises: warm-up plus in-flight requests add about
// 2.8 MB per region on top of this cap.
const SPEED_BYTE_CAP = 22_000_000;

const pending = new Map<string, (entry: PerformanceResourceTiming) => void>();
new PerformanceObserver((list) => {
  for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
    pending.get(entry.name)?.(entry);
    pending.delete(entry.name);
  }
}).observe({ type: "resource" });

// Steam's servers send no CORS headers, so responses are opaque: the body can't be read, but
// Resource Timing still reports when the last byte arrived.
async function load(url: string): Promise<PerformanceResourceTiming> {
  const done = new Promise<PerformanceResourceTiming>((resolve) => pending.set(url, resolve));
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    await fetch(url, { mode: "no-cors", cache: "no-store", signal });
    return await Promise.race([
      done,
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error(`Timed out: ${url}`));
        });
      }),
    ]);
  } finally {
    pending.delete(url);
    performance.clearResourceTimings();
  }
}

const unique = (url: string) => `${url}?t=${crypto.randomUUID()}`;

async function pingHost(host: string): Promise<number | undefined> {
  try {
    await load(unique(`https://${host}/`));
    const samples: number[] = [];
    for (let i = 0; i < PING_SAMPLES; i++) {
      samples.push((await load(unique(`https://${host}/`))).duration);
    }
    return median(samples);
  } catch {
    return undefined;
  }
}

async function pingRegion(region: RegionServers): Promise<RegionResult> {
  for (const host of region.hosts) {
    const pingMs = await pingHost(host);
    if (pingMs !== undefined) return { region, pingMs: Math.round(pingMs), mbps: undefined };
  }
  return { region, pingMs: undefined, mbps: undefined };
}

export async function pingAll(
  regions: readonly RegionServers[],
  onProgress: (done: number) => void,
): Promise<RegionResult[]> {
  const results: RegionResult[] = [];
  const queue = [...regions];
  const worker = async () => {
    for (let region = queue.shift(); region; region = queue.shift()) {
      results.push(await pingRegion(region));
      onProgress(results.length);
    }
  };
  await Promise.all(Array.from({ length: PING_CONCURRENCY }, worker));
  return results;
}

async function warmUp(host: string): Promise<boolean> {
  const results = await Promise.allSettled(
    CHUNKS.map((c) => load(unique(`https://${host}${c.path}`))),
  );
  return results.every((r) => r.status === "fulfilled");
}

export async function downloadSpeed(region: RegionServers): Promise<number | undefined> {
  const warm = await Promise.all(region.hosts.map(warmUp));
  const hosts = region.hosts.filter((_, i) => warm[i]);
  if (hosts.length === 0) return undefined;
  let bytes = 0;
  let next = 0;
  const start = performance.now();
  const worker = async (id: number) => {
    const host = hosts[id % hosts.length] ?? "";
    while (performance.now() - start < SPEED_MS && bytes < SPEED_BYTE_CAP) {
      const chunk = CHUNKS[next++ % CHUNKS.length];
      if (!chunk) return;
      try {
        await load(unique(`https://${host}${chunk.path}`));
        bytes += chunk.bytes;
      } catch {
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: SPEED_WORKERS }, (_, i) => worker(i)));
  const seconds = (performance.now() - start) / 1000;
  return bytes > 0 ? Math.round((bytes * 8) / seconds / 1e6) : undefined;
}
