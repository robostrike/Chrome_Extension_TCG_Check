// US dollars to other currencies, from the European Central Bank's daily rates (via frankfurter.dev).
const DAY = 24 * 60 * 60000;
export const CURRENCIES = { CAD: "Canadian dollar", USD: "US dollar", EUR: "Euro", GBP: "British pound", AUD: "Australian dollar", JPY: "Japanese yen" };

export async function getUsdRates({ client, storage, now = Date.now() }) {
  const saved = (await storage.get("usdRates")).usdRates || null;
  if (saved && now - saved.checked < DAY) return saved;
  try {
    const symbols = Object.keys(CURRENCIES).filter(code => code !== "USD").join(",");
    const data = await client.getJson(`https://api.frankfurter.dev/v1/latest?base=USD&symbols=${symbols}`);
    if (!(Number(data?.rates?.CAD) > 0)) return saved;
    const usdRates = { rates: data.rates, date: data.date, checked: now };
    await storage.set({ usdRates });
    return usdRates;
  } catch { return saved; } // An older rate, shown with its date, beats none.
}
