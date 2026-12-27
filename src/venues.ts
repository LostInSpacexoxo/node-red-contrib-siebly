import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { SpotClient as Htx } from "@siebly/htx-api";
import { MainClient as Binance } from "binance";
import { RestClientV5 as Bybit } from "bybit-api";
import { RestClient as Okx } from "okx-api";
import {
  RestClientV3 as BitgetPublic,
  RestClientV2 as Bitget,
} from "bitget-api";
import { randomUUID } from "node:crypto";
import type { Credentials, Market, Order } from "./safety";

type Level = [string, string];
type Book = { bids: Level[]; asks: Level[] };
type RawBook = { bids: unknown[][]; asks: unknown[][] };
type Trade = { id: string; price: string; quantity: string };
interface Client {
  book(): Promise<Book>;
  trades(): Promise<Trade[]>;
  place(order: Order): Promise<unknown>;
  cancel(id: string): Promise<boolean>;
}
function check(success: unknown): asserts success {
  if (!success) throw new Error("Unconfirmed SDK response");
}
function positive(value: unknown) {
  check(
    (typeof value === "string" || typeof value === "number") &&
      Number.isFinite(Number(value)) &&
      Number(value) > 0,
  );
  return String(value);
}
function book({ bids, asks }: RawBook): Book {
  const levels = (rows: unknown[][]) =>
    rows.slice(0, 20).map(([p, q]): Level => [positive(p), positive(q)]);
  check(bids.length && asks.length);
  return { bids: levels(bids), asks: levels(asks) };
}
function trade(
  id: string | number,
  price: string | number,
  quantity: string | number,
): Trade {
  check((typeof id === "string" && id.length > 0) || Number.isFinite(id));
  return {
    id: String(id),
    price: positive(price),
    quantity: positive(quantity),
  };
}
function numericId(id: string) {
  const value = Number(id);
  check(Number.isSafeInteger(value) && value > 0 && String(value) === id);
  return value;
}
function bybitResult<T>(response: { retCode: number; result: T }) {
  check(response.retCode === 0);
  return response.result;
}
function krakenResult<T>(response: { error: string[]; result: T }) {
  check(response.error.length === 0);
  return response.result;
}
function data<T>(response: { code: string; data: T }) {
  check(response.code === "00000" || response.code === "200000");
  return response.data;
}

// Each SDK constructs the request, including all attribution and signing.
// Fetch provides a common timeout and refuses redirects of signed requests.
const transport = {
  customFetchFn: (url: string, init: RequestInit) =>
    fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    }),
};

export function client({ venue, symbol }: Market, auth?: Credentials): Client {
  const options = auth
    ? { ...transport, apiKey: auth.apiKey, apiSecret: auth.apiSecret }
    : transport;
  switch (venue) {
    case "gateio": {
      const c = new Gate(options);
      const pair = { currency_pair: symbol };
      return {
        async book() {
          return book(await c.getSpotOrderBook({ ...pair, limit: 20 }));
        },
        async trades() {
          return (await c.getSpotTrades({ ...pair, limit: 100 })).map((t) =>
            trade(t.id, t.price, t.amount),
          );
        },
        async place({ side, price, quantity }) {
          return (
            await c.submitSpotOrder({
              ...pair,
              type: "limit",
              account: "spot",
              side,
              price,
              amount: quantity,
              time_in_force: "gtc",
            })
          ).id;
        },
        async cancel(id) {
          return (
            (
              await c.cancelSpotOrder({
                ...pair,
                order_id: id,
                account: "spot",
              })
            ).id === id
          );
        },
      };
    }
    case "kucoin": {
      const c = new Kucoin({ ...options, apiPassphrase: auth?.pass });
      return {
        async book() {
          return book(data(await c.getOrderBookLevel20({ symbol })));
        },
        async trades() {
          return data(await c.getTradeHistories({ symbol })).map((t) =>
            trade(t.sequence, t.price, t.size),
          );
        },
        async place({ side, price, quantity }) {
          return data(
            await c.submitHFOrder({
              symbol,
              side,
              price,
              size: quantity,
              type: "limit",
              clientOid: randomUUID(),
            }),
          ).orderId;
        },
        async cancel(orderId) {
          return (
            data(await c.cancelHFOrder({ orderId, symbol })).orderId === orderId
          );
        },
      };
    }
    case "coinbase": {
      const c = new Coinbase(options);
      const product = { product_id: symbol };
      return {
        async book() {
          const { pricebook } = await c.getPublicProductBook({
            ...product,
            limit: 20,
          });
          return book({
            bids: pricebook.bids.map((t) => [t.price, t.size]),
            asks: pricebook.asks.map((t) => [t.price, t.size]),
          });
        },
        async trades() {
          return (
            await c.getPublicMarketTrades({ ...product, limit: 100 })
          ).trades.map((t) => trade(t.trade_id, t.price, t.size));
        },
        async place({ side, price, quantity }) {
          const result = await c.submitOrder({
            ...product,
            client_order_id: c.generateNewOrderId(),
            side: side === "buy" ? "BUY" : "SELL",
            order_configuration: {
              limit_limit_gtc: {
                base_size: quantity,
                limit_price: price,
                post_only: false,
              },
            },
          });
          check(result.success === true);
          return result.success_response?.order_id;
        },
        async cancel(id) {
          const [result] = (await c.cancelOrders({ order_ids: [id] })).results;
          return result.success === true && result.order_id === id;
        },
      };
    }
    case "hyperliquid": {
      const c = new Hyperliquid({ ...transport, privateKey: auth?.apiSecret });
      return {
        async book() {
          const { levels } = await c.getOrderBook({ coin: symbol });
          return book({
            bids: levels[0].map((t) => [t.px, t.sz]),
            asks: levels[1].map((t) => [t.px, t.sz]),
          });
        },
        async trades() {
          return (await c.getRecentTrades({ coin: symbol })).map((t) =>
            trade(t.tid, t.px, t.sz),
          );
        },
        async place({ side, price, quantity }) {
          const result = await c.submitOrder({
            orders: [
              {
                a: symbol,
                b: side === "buy",
                p: price,
                s: quantity,
                r: false,
                t: { limit: { tif: "Gtc" } },
              },
            ],
          });
          check(result.status === "ok");
          const [status] = result.response.data.statuses;
          if (typeof status === "object" && "resting" in status)
            return status.resting.oid;
          if (typeof status === "object" && "filled" in status)
            return status.filled.oid;
          throw new Error("Order unconfirmed");
        },
        async cancel(id) {
          const result = await c.cancelOrders({
            cancels: [{ a: symbol, o: numericId(id) }],
          });
          return (
            result.status === "ok" &&
            result.response.data.statuses[0] === "success"
          );
        },
      };
    }
    case "kraken": {
      const c = new Kraken(options);
      return {
        async book() {
          return book(
            Object.values(
              krakenResult(await c.getOrderBook({ pair: symbol, count: 20 })),
            )[0],
          );
        },
        async trades() {
          const rows = Object.values(
            krakenResult(await c.getRecentTrades({ pair: symbol, count: 100 })),
          ).find(Array.isArray);
          check(rows);
          return rows.map((t) => trade(t[6], t[0], t[1]));
        },
        async place({ side, price, quantity }) {
          return krakenResult(
            await c.submitOrder({
              pair: symbol,
              type: side,
              ordertype: "limit",
              price,
              volume: quantity,
            }),
          ).txid[0];
        },
        async cancel(id) {
          return krakenResult(await c.cancelOrder({ txid: id })).count === 1;
        },
      };
    }
    case "htx": {
      const c = new Htx(options);
      return {
        async book() {
          return book(
            (await c.getMarketDepth({ symbol, type: "step0", depth: 20 })).tick,
          );
        },
        async trades() {
          return (await c.getHistoryTrades({ symbol, size: 100 })).data.flatMap(
            (g) => g.data.map((t) => trade(t["trade-id"], t.price, t.amount)),
          );
        },
        async place({ side, price, quantity }) {
          check(auth);
          const result = await c.submitOrder({
            symbol,
            "account-id": auth.account,
            type: side === "buy" ? "buy-limit" : "sell-limit",
            price,
            amount: quantity,
          });
          check(result.status === "ok");
          return result.data;
        },
        async cancel(orderId) {
          const result = await c.cancelOrderById({ orderId });
          return result.status === "ok" && result.data === orderId;
        },
      };
    }
    case "binance": {
      const c = new Binance({
        ...transport,
        api_key: auth?.apiKey,
        api_secret: auth?.apiSecret,
      });
      return {
        async book() {
          return book(await c.getOrderBook({ symbol, limit: 20 }));
        },
        async trades() {
          return (await c.getRecentTrades({ symbol, limit: 100 })).map((t) =>
            trade(t.id, t.price, t.qty),
          );
        },
        async place({ side, price, quantity }) {
          return (
            await c.submitNewOrder({
              symbol,
              side: side === "buy" ? "BUY" : "SELL",
              type: "LIMIT",
              quantity,
              price,
              timeInForce: "GTC",
            })
          ).orderId;
        },
        async cancel(id) {
          return (
            (await c.cancelOrder({ symbol, orderId: numericId(id) }))
              .orderId === numericId(id)
          );
        },
      };
    }
    case "bybit": {
      const c = new Bybit({
        ...transport,
        key: auth?.apiKey,
        secret: auth?.apiSecret,
      });
      const spot = { symbol, category: "spot" as const };
      return {
        async book() {
          const { a, b } = bybitResult(
            await c.getOrderbook({ ...spot, limit: 20 }),
          );
          return book({ asks: a, bids: b });
        },
        async trades() {
          return bybitResult(
            await c.getPublicTradingHistory({ ...spot, limit: 60 }),
          ).list.map((t) => trade(t.execId, t.price, t.size));
        },
        async place({ side, price, quantity }) {
          return bybitResult(
            await c.submitOrder({
              ...spot,
              side: side === "buy" ? "Buy" : "Sell",
              orderType: "Limit",
              price,
              qty: quantity,
            }),
          ).orderId;
        },
        async cancel(orderId) {
          return (
            bybitResult(await c.cancelOrder({ ...spot, orderId })).orderId ===
            orderId
          );
        },
      };
    }
    case "okx": {
      const c = new Okx({ ...options, apiPass: auth?.pass });
      const instId = symbol;
      return {
        async book() {
          return book((await c.getOrderBook({ instId, sz: "20" }))[0]);
        },
        async trades() {
          return (await c.getTrades({ instId })).map((t) =>
            trade(t.tradeId, t.px, t.sz),
          );
        },
        async place({ side, price, quantity }) {
          const [result] = await c.submitOrder({
            instId,
            tdMode: "cash",
            side,
            ordType: "limit",
            px: price,
            sz: quantity,
          });
          check(result.sCode === "0");
          return result.ordId;
        },
        async cancel(ordId) {
          const [result] = await c.cancelOrder({ instId, ordId });
          return result.sCode === "0" && result.ordId === ordId;
        },
      };
    }
    case "bitget": {
      const c = new Bitget({ ...options, apiPass: auth?.pass });
      const publicClient = new BitgetPublic(transport);
      return {
        async book() {
          const { a, b } = data(
            await publicClient.getOrderBook({
              category: "SPOT",
              symbol,
              limit: "20",
            }),
          );
          return book({ asks: a, bids: b });
        },
        async trades() {
          return data(
            await publicClient.getFills({
              category: "SPOT",
              symbol,
              limit: "100",
            }),
          ).map((t) => trade(t.execId, t.price, t.size));
        },
        async place({ side, price, quantity }) {
          return data(
            await c.spotSubmitOrder({
              symbol,
              side,
              orderType: "limit",
              force: "gtc",
              price,
              size: quantity,
            }),
          ).orderId;
        },
        async cancel(orderId) {
          return (
            data(await c.spotCancelOrder({ symbol, orderId })).orderId ===
            orderId
          );
        },
      };
    }
  }
}
