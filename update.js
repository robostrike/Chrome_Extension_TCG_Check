// Checks GitHub for a newer release, at most twice a day.
const REPOSITORY = "robostrike/Chrome_Extension_TCG_Check";
const CHECK_EVERY = 12 * 60 * 60000;

export function isNewer(candidate, current) {
  const [left, right] = [candidate, current].map(version => String(version).split(".").map(Number));
  if (![...left, ...right].every(Number.isInteger)) return false;
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference) return difference > 0;
  }
  return false;
}

// Returns the newer version number, or null.
export async function getUpdate({ client, storage, current, now = Date.now() }) {
  let saved = (await storage.get("latestRelease")).latestRelease || null;
  if (!saved || now - saved.checked >= CHECK_EVERY) {
    let version = saved?.version || null;
    try { version = String((await client.getJson(`https://api.github.com/repos/${REPOSITORY}/releases/latest`)).tag_name || "").replace(/^v/, "") || version; }
    catch { /* Offline, or nothing published yet. Try again later. */ }
    saved = { version, checked: now };
    await storage.set({ latestRelease: saved });
  }
  return saved.version && isNewer(saved.version, current) ? saved.version : null;
}
