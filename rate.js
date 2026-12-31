// US to Canadian dollars, from the European Central Bank's daily rates (via frankfurter.dev).
const DAY = 24 * 60 * 60000;

export async function getUsdToCad({ client, storage, now = Date.now() }) {
  const saved = (await storage.get("usdToCad")).usdToCad || null;
  if (saved && now - saved.checked < DAY) return saved;
  try {
    const data = await client.getJson("https://api.frankfurter.dev/v1/latest?base=USD&symbols=CAD"), rate = Number(data?.rates?.CAD);
    if (!(rate > 0)) return saved;
    const usdToCad = { rate, date: data.date, checked: now };
    await storage.set({ usdToCad });
    return usdToCad;
  } catch { return saved; } // An older rate, shown with its date, beats none.
}
