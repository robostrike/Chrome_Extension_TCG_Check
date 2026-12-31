// One shared request queue. Shopify throttles by visitor across many shops at once, so stores must
// not be fetched independently: a 429 from one store pauses all of them.
export class ThrottledError extends Error {}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createClient({
  fetchImpl = (...args) => fetch(...args), concurrency = 5, gapMs = 150, burst = 40, burstWindowMs = 60000,
  slowGapMs = 700, defaultPauseMs = 30000, maxPauseMs = 90000, cacheMs = 10 * 60000, maxCache = 400, timeoutMs = 12000
} = {}) {
  const waiting = [];
  const recent = [];
  const cache = new Map();
  let active = 0, nextStart = 0, pausedUntil = 0, pumping = false;

  async function pump() {
    if (pumping) return;
    pumping = true;
    while (waiting.length && active < concurrency) {
      const wait = Math.max(nextStart, pausedUntil) - Date.now();
      if (wait > 0) { await sleep(wait); continue; }
      const job = waiting.shift();
      const now = Date.now();
      while (recent.length && recent[0] < now - burstWindowMs) recent.shift();
      recent.push(now);
      nextStart = now + (recent.length > burst ? slowGapMs : gapMs);
      active++;
      job().finally(() => { active--; pump(); });
    }
    pumping = false;
  }

  async function attempt(url, body, retried) {
    const response = await fetchImpl(url, {
      ...(body ? { method: "POST", body: JSON.stringify(body), headers: { Accept: "application/json", "Content-Type": "application/json" } } : { method: "GET", headers: { Accept: "application/json" } }), credentials: "omit", signal: AbortSignal.timeout(timeoutMs)
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      const pause = Math.min(seconds > 0 ? seconds * 1000 : defaultPauseMs, maxPauseMs);
      pausedUntil = Math.max(pausedUntil, Date.now() + pause);
      if (retried) throw new ThrottledError("Store is limiting requests. Wait a minute, then search again.");
      return { retry: true };
    }
    if (!response.ok) {
      const error = new Error(response.status === 403 ? "Store blocked the automated search (HTTP 403)." : `Store returned HTTP ${response.status}.`);
      error.status = response.status;
      throw error;
    }
    try { return { data: await response.json() }; }
    catch { throw new Error("Store did not return product data."); }
  }

  const enqueue = task => new Promise((resolve, reject) => {
    waiting.push(() => task().then(resolve, reject));
    pump();
  });

  // Passing a body sends a POST, which is still only used to read data.
  function getJson(url, body = null) {
    const address = String(url), key = body ? `${address} ${JSON.stringify(body)}` : address;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < cacheMs) return hit.promise;
    const promise = (async () => {
      const first = await enqueue(() => attempt(address, body, false));
      return first.retry ? (await enqueue(() => attempt(address, body, true))).data : first.data;
    })();
    cache.set(key, { at: Date.now(), promise });
    promise.catch(() => cache.delete(key));
    if (cache.size > maxCache) cache.delete(cache.keys().next().value);
    return promise;
  }

  return { getJson, pausedForMs: () => Math.max(0, pausedUntil - Date.now()) };
}

export const storeClient = createClient();
// Scryfall asks for 50-100 ms between requests.
export const catalogClient = createClient({ concurrency: 2, gapMs: 110, burst: 1000, cacheMs: 60 * 60000 });
