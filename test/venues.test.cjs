const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes, generateKeyPairSync } = require("node:crypto");
const { client } = require("../dist/venues");
const { symbols, disclosure } = require("../dist/safety");
const { trader } = require("../dist/orders");

const bids = [["99", "2"]],
  asks = [["101", "3"]];
const book = { bids, asks },
  price = "100",
  size = "0.1",
  orderId = "123";
const kucoin = (data) => ({ code: "200000", data });
const okx = (data) => ({ code: "0", msg: "", data: [data] });
const bitget = (data) => ({ code: "00000", data });
const bybit = (result) => ({ retCode: 0, result });
const kraken = (result) => ({ error: [], result });
const htx = (data) => ({ status: "ok", data });
const hyperliquid = (type, status) => ({
  status: "ok",
  response: { type, data: { statuses: [status] } },
});

// The SDK handles serialization, IDs, broker fields and signing. Only the HTTP response is replaced.
const fixtures = {
  gateio: [
    book,
    [{ id: "1", price, amount: size }],
    { id: orderId },
    { id: orderId },
  ],
  kucoin: [
    kucoin(book),
    kucoin([{ sequence: "1", price, size }]),
    kucoin({ orderId }),
    kucoin({ orderId }),
  ],
  coinbase: [
    {
      pricebook: {
        bids: [{ price: "99", size: "2" }],
        asks: [{ price: "101", size: "3" }],
      },
    },
    { trades: [{ trade_id: "1", price, size }] },
    { success: true, success_response: { order_id: orderId } },
    { results: [{ success: true, order_id: orderId }] },
  ],
  hyperliquid: [
    {
      coin: "BTC",
      levels: [[{ px: "99", sz: "2" }], [{ px: "101", sz: "3" }]],
    },
    [{ tid: 1, px: price, sz: size }],
    hyperliquid("order", { resting: { oid: 123 } }),
    hyperliquid("cancel", "success"),
  ],
  kraken: [
    kraken({ XXBTZUSD: book }),
    kraken({ XXBTZUSD: [[price, size, 0, "b", "l", "", 1]], last: "1" }),
    kraken({ txid: [orderId] }),
    kraken({ count: 1 }),
  ],
  htx: [
    { status: "ok", tick: { bids: [[99, 2]], asks: [[101, 3]] } },
    htx([{ data: [{ "trade-id": 1, price: 100, amount: 0.1 }] }]),
    htx(orderId),
    htx(orderId),
  ],
  binance: [
    book,
    [{ id: 1, price, qty: size }],
    { orderId: 123 },
    { orderId: 123 },
  ],
  bybit: [
    bybit({ a: asks, b: bids }),
    bybit({ list: [{ execId: "1", price, size }] }),
    bybit({ orderId }),
    bybit({ orderId }),
  ],
  okx: [
    okx(book),
    okx({ tradeId: "1", px: price, sz: size }),
    okx({ sCode: "0", ordId: orderId }),
    okx({ sCode: "0", ordId: orderId }),
  ],
  bitget: [
    bitget({ a: asks, b: bids }),
    bitget([{ execId: "1", price, size }]),
    bitget({ orderId }),
    bitget({ orderId }),
  ],
};
const info = {
  allPerpMetas: [{ universe: [{ name: "BTC", szDecimals: 5 }] }],
  spotMeta: { tokens: [], universe: [] },
  perpDexs: [null],
  userRole: { role: "user" },
  maxBuilderFee: 100,
};

function intercept(t, venue) {
  const requests = [];
  const referrals = [];
  t.mock.method(global, "fetch", async (url, init) => {
    const { body = "", headers } = init;
    const fields = body.startsWith("{")
      ? JSON.parse(body)
      : Object.fromEntries(new URLSearchParams(body));
    const query = Object.fromEntries(new URL(url).searchParams);
    const values = {
      ...query,
      ...fields,
      ...Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
      ),
    };
    if (venue === "hyperliquid") {
      if (Object.hasOwn(info, fields.type))
        return Response.json(info[fields.type]);
      if (fields.action?.type === "setReferrer") {
        referrals.push(fields);
        return Response.json({ status: "ok", response: { type: "default" } });
      }
    }
    requests.push({ values, url, method: init.method });
    return Response.json(fixtures[venue][requests.length - 1] ?? {});
  });
  return { requests, referrals };
}

function fakeEnvironment(venue) {
  const prefix = "SIEBLY_" + venue.toUpperCase() + "_";
  const random = () => randomBytes(32).toString("base64");
  process.env[prefix + "KEY"] = random();
  process.env[prefix + "SECRET"] =
    venue === "coinbase"
      ? generateKeyPairSync("ec", {
          namedCurve: "prime256v1",
        }).privateKey.export({ type: "pkcs8", format: "pem" })
      : random();
  process.env[prefix + "PASSPHRASE"] = random();
  process.env[prefix + "ACCOUNT_ID"] = "123";
  process.env[prefix + "PRIVATE_KEY"] = "0x" + randomBytes(32).toString("hex");
  return prefix;
}

const signatures = {
  gateio: "sign",
  kucoin: "kc-api-sign",
  coinbase: "authorization",
  hyperliquid: "signature",
  kraken: "api-sign",
  htx: "Signature",
  binance: "signature",
  bybit: "x-bapi-sign",
  okx: "ok-access-sign",
  bitget: "access-sign",
};
const broker = {
  gateio: (v) => assert.equal(v["x-gate-channel-id"], "gateapinode"),
  kucoin: (v) => {
    assert.equal(v["kc-api-partner"], "NODESDK");
    assert.ok(v["kc-api-partner-sign"]);
  },
  coinbase: (v) => assert.match(v.client_order_id, /^cbnode/),
  hyperliquid: (v, referrals) => {
    assert.equal(v.action.type, "order");
    assert.equal(v.action.builder.f, 100);
    assert.match(v.action.builder.b, /^0x[a-f0-9]{40}$/);
    assert.equal(referrals[0].action.code, "SIEBLY");
    assert.ok(referrals[0].signature.r);
  },
  kraken: (v) => assert.equal(v.broker, "AA56 N84G TOOP ELJQ"),
  htx: (v) => assert.equal(v.channel_code, "AA8568bd0c"),
  binance: (v) => assert.match(v.newClientOrderId, /^x-C5MUFJUJ/),
  bybit: (v) => assert.equal(v["x-referer"], "bybitapinode"),
  okx: (v) => assert.equal(v.tag, "159881cb7207BCDE"),
  bitget: (v) => assert.equal(v["x-channel-api-code"], "hbnni"),
};

for (const [venue, symbol] of Object.entries(symbols)) {
  test(
    venue + " keyless reads, signed limit attribution and owned cancellation",
    async (t) => {
      const prefix = fakeEnvironment(venue);
      const pair = { venue, symbol };
      const { requests, referrals } = intercept(t, venue);
      const api = client(pair);
      assert.deepEqual(await api.book(), book);
      assert.deepEqual(await api.trades(), [
        { id: "1", price, quantity: size },
      ]);
      for (const { values, url } of requests) {
        assert.ok(url.startsWith("https://"));
        assert.ok(!values[signatures[venue]]);
        assert.ok(
          !JSON.stringify(values).includes(process.env[prefix + "KEY"]),
        );
      }
      const place = trader(pair, "order", true);
      const cancel = trader(pair, "cancel", true);
      await assert.rejects(cancel({ orderId }), /unknown/);
      await assert.rejects(
        place({ side: "buy", price, quantity: "0.11" }),
        /cap/,
      );
      assert.equal(requests.length, 2);
      const placed = await place({ side: "buy", price, quantity: size });
      assert.equal(placed.orderId, orderId);
      assert.equal(placed.dryRun, false);
      assert.ok(
        requests[2].values[signatures[venue]],
        Object.keys(requests[2].values).join(","),
      );
      const submitted = requests[2].values;
      const limit =
        submitted.order_configuration?.limit_limit_gtc ??
        submitted.action?.orders[0] ??
        submitted;
      assert.equal(
        limit.price ?? limit.px ?? limit.p ?? limit.limit_price,
        price,
      );
      assert.equal(
        limit.quantity ??
          limit.size ??
          limit.amount ??
          limit.qty ??
          limit.sz ??
          limit.s ??
          limit.volume ??
          limit.base_size,
        size,
      );
      broker[venue](requests[2].values, referrals);
      if (venue === "hyperliquid") assert.equal(placed.disclosure, disclosure);
      await assert.rejects(
        trader({ ...pair, symbol: "ETH" }, "cancel", true)(placed),
        /unknown/,
      );
      const field = prefix + (venue === "hyperliquid" ? "PRIVATE_KEY" : "KEY");
      const original = process.env[field];
      process.env[field] =
        venue === "hyperliquid"
          ? "0x" + randomBytes(32).toString("hex")
          : randomBytes(16).toString("hex");
      await assert.rejects(cancel(placed), /unknown/);
      process.env[field] = original;
      const pending = cancel(placed);
      await assert.rejects(cancel(placed), /pending|unknown/);
      assert.equal((await pending).orderId, orderId);
      assert.ok(requests[3].values[signatures[venue]]);
      assert.equal(requests.length, 4);
      await assert.rejects(cancel(placed), /unknown/);
    },
  );
}

test("failed submissions never confer ownership and rejected cancellations can be retried", async (t) => {
  const pair = { venue: "bybit", symbol: "ETHUSDT" };
  fakeEnvironment(pair.venue);
  const place = trader(pair, "order", true);
  const cancel = trader(pair, "cancel", true);
  const input = { side: "sell", price: "1", quantity: "10" };
  const replies = [1, 0, 1, 0];
  t.mock.method(global, "fetch", async () =>
    Response.json({ retCode: replies.shift(), result: { orderId } }),
  );
  await assert.rejects(place(input));
  await assert.rejects(cancel({ orderId }), /unknown/);
  await place(input);
  await assert.rejects(cancel({ orderId }));
  await cancel({ orderId });
  assert.equal(replies.length, 0);
});

test("public probe requires explicit opt-in and reports every venue after failure", async (t) => {
  const probe = require("../scripts/live.cjs");
  const original = process.env.RUN_LIVE_TESTS;
  const code = process.exitCode;
  t.after(() => {
    process.exitCode = code;
    if (original === undefined) delete process.env.RUN_LIVE_TESTS;
    else process.env.RUN_LIVE_TESTS = original;
  });
  const lines = [];
  t.mock.method(console, "log", (...args) => lines.push(args));
  const requests = t.mock.method(global, "fetch", async () => {
    throw new Error("offline");
  });
  process.env.RUN_LIVE_TESTS = "true";
  await probe();
  assert.equal(requests.mock.callCount(), 0);
  assert.match(lines.shift()[0], /^SKIP /);
  process.env.RUN_LIVE_TESTS = "1";
  await probe();
  assert.equal(process.exitCode, 1);
  assert.deepEqual(
    lines.map(([status, name]) => [status, name]),
    Object.keys(symbols).map((name) => ["FAIL", name]),
  );
});
