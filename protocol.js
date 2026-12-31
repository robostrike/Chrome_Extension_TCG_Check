// Chrome can keep running an old background script after the files change. The panel compares this
// version with the one in each reply, so a mismatch gives a clear message instead of a crash.
// Keep it equal to "version" in manifest.json (a test checks this).
export const VERSION = "3.3.0";

export class ReloadNeededError extends Error {}

const isCardList = value => Array.isArray(value?.cards) && Array.isArray(value?.related);
const COMPLETE = {
  IDENTIFY_CARD: data => typeof data?.needsChoice === "boolean" && isCardList(data.choices),
  SEARCH_CARD: data => ["stores", "products", "best"].every(key => Array.isArray(data?.[key])) && Boolean(data.hidden)
};

// Returns the reply, or throws an error the panel can show.
export function checkReply(type, reply) {
  if (!reply) throw new ReloadNeededError("The extension's background script did not answer. Reload the extension to continue.");
  if (reply.version !== VERSION) throw new ReloadNeededError("The extension was updated. Reload it to continue.");
  if (reply.ok && COMPLETE[type] && !COMPLETE[type](reply.data)) throw new Error("The search returned incomplete data. Try again.");
  return reply;
}
