import { createHash } from "node:crypto";

export const symbols = {
  gateio: "BTC_USDT",
  kucoin: "BTC-USDT",
  coinbase: "BTC-USD",
  hyperliquid: "BTC",
  kraken: "XBTUSD",
  htx: "btcusdt",
  binance: "BTCUSDT",
  bybit: "BTCUSDT",
  okx: "BTC-USDT",
  bitget: "BTCUSDT",
};
export type Venue = keyof typeof symbols;
export type Market = { venue: Venue; symbol: string };
export type Order = {
  side: "buy" | "sell";
  quantity: string;
  price: string;
  notional: string;
};
export const disclosure =
  "Hyperliquid SDK may set referral SIEBLY and attempt builder approval with a main wallet. Approved orders include a 0.1% Siebly builder fee.";
export class InputError extends Error {}

const dashedPair = /^[A-Z0-9]+-[A-Z0-9]+$/;
const symbolFormats: Partial<Record<Venue, RegExp>> = {
  gateio: /^[A-Z0-9]+_[A-Z0-9]+$/,
  kucoin: dashedPair,
  coinbase: dashedPair,
  okx: dashedPair,
  hyperliquid: /^[a-zA-Z0-9]+$/,
  htx: /^[a-z0-9]+$/,
};

export function market({ venue, symbol }: Market): Market {
  if (
    typeof venue !== "string" ||
    !Object.hasOwn(symbols, venue) ||
    typeof symbol !== "string" ||
    symbol.length > 40
  )
    throw new InputError("Invalid venue or symbol");
  const pattern = symbolFormats[venue] ?? /^[A-Z0-9]+$/;
  if (!pattern.test(symbol)) throw new InputError("Invalid venue symbol");
  return { venue, symbol };
}

// Fixed-point comparison preserves the exact decimal strings sent to the SDK.
const scale = 10n ** 18n;
function decimal(value: unknown) {
  const text = typeof value === "number" ? String(value) : value;
  if (
    typeof text !== "string" ||
    !/^(0|[1-9]\d{0,17})(\.\d{1,18})?$/.test(text)
  )
    throw new InputError(
      "Expected a positive decimal (up to 18 fractional digits)",
    );
  const [whole, fraction = ""] = text.split(".");
  const units = BigInt(whole + fraction.padEnd(18, "0"));
  if (units === 0n) throw new InputError("Expected a positive decimal");
  return { units, text };
}
export function orderInput(payload: unknown, cap: unknown = "10"): Order {
  if (!payload || typeof payload !== "object")
    throw new InputError("Expected a limit order");
  const { side, type, price, quantity } = payload as Record<string, unknown>;
  if (
    (side !== "buy" && side !== "sell") ||
    (type !== undefined && type !== "limit")
  )
    throw new InputError("Expected a buy or sell limit order");
  const p = decimal(price),
    q = decimal(quantity),
    limit = decimal(cap).units;
  const amount = p.units * q.units;
  if (limit > 100n * scale || amount > limit * scale)
    throw new InputError("Notional cap exceeded (maximum 100)");
  const digits = amount.toString().padStart(37, "0");
  const notional = (digits.slice(0, -36) + "." + digits.slice(-36))
    .replace(/0+$/, "")
    .replace(/\.$/, "");
  return { side, price: p.text, quantity: q.text, notional };
}

const tracing = () =>
  ["GATE", "KUCOIN", "CB", "KRAKEN", "HTX", "BYBIT", "BITGET"].some(
    (name) => process.env[name + "TRACE"],
  );
const tracedAtLoad = tracing();

export function credentials(venue: Venue) {
  if (tracedAtLoad || tracing())
    throw new InputError("Disable SDK tracing and restart before live trading");
  function read(field: string) {
    const value = process.env["SIEBLY_" + venue.toUpperCase() + "_" + field];
    if (!value?.trim()) throw new InputError("Missing environment credentials");
    return value;
  }
  const apiKey = venue === "hyperliquid" ? "" : read("KEY");
  const apiSecret =
    venue === "hyperliquid" ? read("PRIVATE_KEY") : read("SECRET");
  const pass = ["kucoin", "bitget", "okx"].includes(venue)
    ? read("PASSPHRASE")
    : undefined;
  const account = venue === "htx" ? read("ACCOUNT_ID") : "";
  const scope = createHash("sha256")
    .update(JSON.stringify([apiKey, apiSecret, pass, account]))
    .digest("hex");
  return { apiKey, apiSecret, pass, account, scope };
}
export type Credentials = ReturnType<typeof credentials>;
