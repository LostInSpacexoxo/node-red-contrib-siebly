import {
  credentials,
  disclosure,
  InputError,
  Market,
  orderInput,
} from "./safety";
import { client } from "./venues";

const owned = new Set<string>();
const pending = new Set<string>();

function orderId(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
    return String(value);
  if (typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value))
    return value;
  throw new InputError("Invalid or missing order ID");
}

export function trader(
  market: Market,
  action: "order" | "cancel",
  live: boolean,
  cap?: string,
) {
  let cached: { scope: string; api: ReturnType<typeof client> } | undefined;
  return async (payload: unknown) => {
    const preview = {
      ...market,
      action,
      dryRun: live !== true,
      ...(market.venue === "hyperliquid" ? { disclosure } : {}),
    };
    const order = action === "order" ? orderInput(payload, cap) : undefined;
    const id = order
      ? undefined
      : orderId((payload as { orderId?: unknown })?.orderId);
    if (preview.dryRun)
      return order ? { ...preview, ...order } : { ...preview, orderId: id };

    const auth = credentials(market.venue);
    const key = (value: string) =>
      JSON.stringify([auth.scope, market.venue, market.symbol, value]);
    if (cached?.scope !== auth.scope)
      cached = { scope: auth.scope, api: client(market, auth) };
    const { api } = cached;
    if (order) {
      const result = await api.place(order);
      let confirmed: string;
      try {
        confirmed = orderId(result);
      } catch {
        throw new Error("Unconfirmed submission");
      }
      owned.add(key(confirmed));
      if (owned.size > 10000) owned.delete(owned.values().next().value!);
      return { ...preview, ...order, orderId: confirmed };
    }
    if (!id || !owned.has(key(id)) || pending.has(key(id)))
      throw new InputError("Order is unknown or cancellation is pending");
    const record = key(id);
    pending.add(record);
    try {
      if (!(await api.cancel(id))) throw new Error("Unconfirmed cancellation");
      owned.delete(record);
      return { ...preview, orderId: id };
    } finally {
      pending.delete(record);
    }
  };
}
