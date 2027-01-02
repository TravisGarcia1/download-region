import { median, type RegionResult } from "./rank";
import { CHUNKS, type RegionServers } from "./regions";
import { MIN_MS, average, isStable, summarize, type Transfer } from "./speed";

const PING_SAMPLES = 4;
const REQUEST_TIMEOUT_MS = 5000;
const MAX_CONNECT_WAIT_MS = 2000;
// A 230 KB chunk takes about one round trip, so too few requests in flight leave a fast line idle
// and the test ranks distance instead of speed. Too many on a slow line split it so thin that
// every chunk times out. Start small and add requests while chunks still finish quickly.
const START_IN_FLIGHT = 6;
const MAX_IN_FLIGHT = 48;
const FAST_CHUNK_MS = 1000;
const CHUNK_TIMEOUT_MS = 10_000;

export interface TestSize {
  byteCap: number;
  maxMs: number;
  hosts?: number;
  startInFlight?: number;
}

// Measured on a 250 Mbps line (2026-12-17): stopping at 15 to 25 MB read 84 to 201 Mbps, inside
// TCP ramp-up. 50 MB is enough below about 150 Mbps; faster lines get an "N+" reading and can
// run the heavier test.
export const QUICK_TEST: TestSize = { byteCap: 50_000_000, maxMs: 6000 };
export const FULL_TEST: TestSize = { byteCap: 150_000_000, maxMs: 10_000 };
// Every region gets this first, to pick which ones get the test above. On a 700 Mbps line
// (2026-12-18, 3 rounds) it read 15 to 38% of the quick test, still inside ramp-up, but ranked
// the regions in the same order.
export const SHORT_TEST: TestSize = { byteCap: 10_000_000, maxMs: 2000 };
// Regions that share the line get less data, which leaves room to test the best of them again
// alone. Short downloads may use 250 MB in all, so a quick run stays under 400 MB.
export const SHARED_TEST: TestSize = { byteCap: 6_000_000, maxMs: 2000 };
// On a slow line, warming up 3 servers and then 6 chunks at once took most of the time and left
// nothing finished inside the 2 seconds. One server and 2 chunks can fill a line that slow.
export const SLOW_LINE_TEST: TestSize = { ...SHORT_TEST, hosts: 1, startInFlight: 2 };
export const SHORT_ROUNDS_BYTES = 250_000_000;

export interface Speed {
  mbps: number;
  capped: boolean;
}

const pending = new Map<string, (entry: PerformanceResourceTiming) => void>();
new PerformanceObserver((list) => {
  for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
    pending.get(entry.name)?.(entry);
    pending.delete(entry.name);
  }
}).observe({ type: "resource" });

// Steam's servers send no CORS headers, so responses are opaque: the body can't be read, but
// Resource Timing still reports when the last byte arrived.
async function load(
  url: string,
  stop: AbortSignal,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<PerformanceResourceTiming> {
  const done = new Promise<PerformanceResourceTiming>((resolve) => pending.set(url, resolve));
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([stop, timeout]);
  try {
    await fetch(url, { mode: "no-cors", cache: "no-store", signal });
    return await Promise.race([
      done,
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error(`Aborted: ${url}`));
        });
      }),
    ]);
  } finally {
    pending.delete(url);
    performance.clearResourceTimings();
  }
}

const unique = (url: string) => `${url}?t=${crypto.randomUUID()}`;

async function pingRegion(
  region: RegionServers,
  onConnect: () => void,
  allConnected: Promise<void>,
  stopTest: AbortSignal,
): Promise<RegionResult> {
  for (const [index, host] of region.hosts.entries()) {
    try {
      await load(unique(`https://${host}/`), stopTest);
      onConnect();
      await allConnected;
      const samples: number[] = [];
      for (let i = 0; i < PING_SAMPLES; i++) {
        samples.push((await load(unique(`https://${host}/`), stopTest)).duration);
      }
      const answering = { ...region, hosts: region.hosts.slice(index) };
      return { region: answering, pingMs: Math.round(median(samples) ?? 0), mbps: undefined };
    } catch {
      stopTest.throwIfAborted();
      continue;
    }
  }
  return { region, pingMs: undefined, mbps: undefined };
}

// Opening many connections at once adds about 10 ms to every answer, so timing waits until all
// of them are open. A server that never answers holds the others up for 2 seconds at most.
export async function pingAll(
  regions: readonly RegionServers[],
  stopTest: AbortSignal,
  onProgress: (done: number, result: RegionResult) => void,
): Promise<RegionResult[]> {
  const connected = new Set<number>();
  let done = 0;
  let open = (): void => undefined;
  const allConnected = new Promise<void>((resolve) => {
    open = resolve;
    setTimeout(resolve, MAX_CONNECT_WAIT_MS);
    stopTest.addEventListener("abort", () => {
      resolve();
    });
  });
  return Promise.all(
    regions.map(async (region) => {
      const onConnect = () => {
        connected.add(region.cell);
        if (connected.size === regions.length) open();
      };
      const result = await pingRegion(region, onConnect, allConnected, stopTest);
      onProgress(++done, result);
      return result;
    }),
  );
}

const WARM_UP_BYTES = CHUNKS.reduce((sum, c) => sum + c.bytes, 0);

async function warmUp(host: string, stopTest: AbortSignal): Promise<boolean> {
  const results = await Promise.allSettled(
    CHUNKS.map((c) => load(unique(`https://${host}${c.path}`), stopTest, CHUNK_TIMEOUT_MS)),
  );
  return results.every((r) => r.status === "fulfilled");
}

export async function downloadSpeed(
  region: RegionServers,
  size: TestSize,
  stopTest: AbortSignal,
  onProgress: (mbps: number) => void,
): Promise<Speed | undefined> {
  const tried = region.hosts.slice(0, size.hosts);
  const warm = await Promise.all(tried.map((host) => warmUp(host, stopTest)));
  stopTest.throwIfAborted();
  const hosts = tried.filter((_, i) => warm[i]);
  if (hosts.length === 0) return undefined;
  const transfers: Transfer[] = [];
  const enough = new AbortController();
  const stop = AbortSignal.any([stopTest, enough.signal]);
  const workers: Promise<void>[] = [];
  const inFlight = new Map<number, number>();
  // Requests are counted at full size when they start, so warm-up, aborted chunks and
  // everything still in flight stay inside the cap.
  const budget = size.byteCap - tried.length * WARM_UP_BYTES;
  let committed = 0;
  let requests = 0;
  let next = 0;
  let stopAt = Infinity;
  const start = performance.now();
  const horizon = () => Math.min(performance.now() - start, ...inFlight.values());
  const finish = (at: number) => {
    stopAt = Math.min(stopAt, at);
    enough.abort();
  };
  const worker = async (id: number) => {
    const host = hosts[id % hosts.length] ?? "";
    while (!stop.aborted) {
      const chunk = CHUNKS[next++ % CHUNKS.length];
      if (!chunk) return;
      if (committed + chunk.bytes > budget) return;
      committed += chunk.bytes;
      const request = requests++;
      inFlight.set(request, performance.now() - start);
      let entry: PerformanceResourceTiming;
      try {
        entry = await load(unique(`https://${host}${chunk.path}`), stop, CHUNK_TIMEOUT_MS);
      } catch {
        return;
      } finally {
        inFlight.delete(request);
      }
      const transfer = {
        start: entry.startTime - start,
        end: entry.responseEnd - start,
        bytes: chunk.bytes,
      };
      transfers.push(transfer);
      const settled = horizon();
      const progress = summarize(transfers, settled);
      if (progress !== undefined) onProgress(progress);
      if (isStable(transfers, settled)) {
        finish(settled);
      } else if (transfer.end >= size.maxMs) {
        // Chunks already on their way may finish. On a slow line, cutting them off threw away
        // most of the reading or all of it.
        return;
      } else if (entry.duration < FAST_CHUNK_MS && workers.length < MAX_IN_FLIGHT) {
        workers.push(worker(workers.length));
      }
    }
  };
  for (let i = 0; i < (size.startInFlight ?? START_IN_FLIGHT); i++) workers.push(worker(i));
  // The array grows while it is awaited; for-of sees workers added along the way.
  for (const w of workers) await w;
  stopTest.throwIfAborted();
  const until = Math.min(stopAt, Math.max(0, ...transfers.map((t) => t.end)));
  // A run that used its whole budget before the speed settled never reached the line's top speed.
  const full = committed + Math.max(...CHUNKS.map((c) => c.bytes)) > budget;
  const capped = full && until < MIN_MS;
  const mbps = capped ? average(transfers, until) : summarize(transfers, until);
  return mbps === undefined ? undefined : { mbps, capped };
}
