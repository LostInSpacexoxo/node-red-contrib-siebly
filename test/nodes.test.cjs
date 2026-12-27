const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const register = require("../dist/siebly");

function registry(load) {
  const types = {};
  load({
    nodes: {
      registerType(name, ctor) {
        types[name] = ctor;
      },
      createNode(node) {
        Object.setPrototypeOf(node, EventEmitter.prototype);
        node.status = () => {};
        node.send = () => {};
      },
    },
  });
  return types;
}
const runtime = registry(register);
function node(type, config = {}) {
  return new runtime["siebly " + type]({
    venue: "binance",
    symbol: "BTCUSDT",
    ...config,
  });
}
function input(node, payload) {
  return new Promise((resolve, reject) => {
    let output;
    node.emit(
      "input",
      { payload, topic: "flow" },
      (msg) => {
        output = msg;
      },
      (error) => (error ? reject(error) : resolve(output)),
    );
  });
}
const order = { side: "buy", price: "100", quantity: "0.1" };
test("editor matches runtime and defaults to dry runs", () => {
  const html = readFileSync("dist/siebly.html", "utf8");
  const editor = registry((RED) =>
    vm.runInNewContext(
      html.match(/<script type="text\/javascript">([\s\S]+?)<\/script>/)[1],
      { RED },
    ),
  );
  assert.equal(Object.keys(editor).length, 5);
  assert.deepEqual(Object.keys(editor).sort(), Object.keys(runtime).sort());
  for (const name of Object.keys(editor)) {
    assert.ok(html.includes('data-template-name="' + name + '"'));
    assert.ok(html.includes('data-help-name="' + name + '"'));
    if (/order$|cancel$/.test(name))
      assert.equal(editor[name].defaults.live.value, false);
  }
});
test("ignores message overrides and uses exact, inclusive caps", async () => {
  const result = await input(node("order"), {
    ...order,
    live: true,
    symbol: "ETHUSDT",
    cap: "1000",
  });
  assert.deepEqual(result.payload, {
    venue: "binance",
    symbol: "BTCUSDT",
    action: "order",
    dryRun: true,
    ...order,
    notional: "10",
  });
  assert.equal(result.topic, "flow");
  assert.equal(
    (await input(node("order", { live: "true" }), order)).payload.dryRun,
    true,
  );
  for (const bad of [
    { side: "BUY" },
    { price: "0" },
    { quantity: "-1" },
    { quantity: "0.100000000000000001" },
    { quantity: "1e-10" },
    { price: "Infinity" },
    { price: [] },
    { price: "1\n" },
    { type: "market" },
  ]) {
    await assert.rejects(input(node("order"), { ...order, ...bad }));
  }
  for (const cap of ["101", "0", "NaN", "", "9.999999999999999999"]) {
    await assert.rejects(input(node("order", { cap }), order));
  }
  await assert.rejects(input(node("order", { venue: "bitmart" }), order));
  await assert.rejects(input(node("order", { symbol: "../invalid" }), order));
});
test("live requires environment credentials and never accepts arbitrary cancellations", async (t) => {
  const key = process.env.SIEBLY_BINANCE_KEY;
  delete process.env.SIEBLY_BINANCE_KEY;
  t.after(() => {
    if (key) process.env.SIEBLY_BINANCE_KEY = key;
  });
  await assert.rejects(
    input(node("order", { live: true }), order),
    /credentials/,
  );
  await assert.rejects(
    input(node("cancel", { live: true }), { orderId: "123" }),
  );
});
test("quote and book preserve the message and discard raw SDK errors", async (t) => {
  const book = { bids: [["99", "2"]], asks: [["101", "3"]] };
  const mock = t.mock.method(global, "fetch", async () => Response.json(book));
  const quote = await input(node("quote"), {});
  assert.equal(quote.topic, "flow");
  assert.deepEqual(quote.payload, {
    venue: "binance",
    symbol: "BTCUSDT",
    bid: "99",
    ask: "101",
  });
  assert.deepEqual((await input(node("book"), {})).payload, {
    venue: "binance",
    symbol: "BTCUSDT",
    ...book,
  });
  mock.mock.mockImplementation(async () => {
    throw new Error("must not reach the user");
  });
  await assert.rejects(input(node("quote"), {}), {
    message: "Market data request failed",
  });
});

test("trade polls suppress duplicates, retry and stop on close", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const messages = [];
  let count = 0;
  t.mock.method(global, "fetch", async () => {
    count++;
    if (count === 2) throw new Error();
    const row = (id) => ({ id, price: "91", qty: "1" });
    return Response.json([row(1), row(count)]);
  });
  const stream = node("trades", { interval: 1 });
  stream.send = (msg) => messages.push(msg.payload.id);
  await tick();
  assert.deepEqual(messages, ["1"]);
  t.mock.timers.tick(1000);
  await tick();
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(count, 2);
  t.mock.timers.tick(1000);
  await tick();
  assert.deepEqual(messages, ["1", "3"]);
  stream.emit("close");
  t.mock.timers.tick(5000);
  await tick();
  assert.equal(count, 3);
});

test("closing while a trade request is pending suppresses delivery", async (t) => {
  let finish;
  t.mock.method(
    global,
    "fetch",
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const stream = node("trades");
  const sent = t.mock.method(stream, "send");
  stream.emit("close");
  await new Promise((resolve) => setImmediate(resolve));
  finish(Response.json([{ id: 1, price: "1", qty: "2" }]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.mock.callCount(), 0);
});

test("live node sanitizes SDK failures and exposes only confirmed fields", async (t) => {
  const { randomBytes } = require("node:crypto");
  const key = randomBytes(16).toString("hex");
  const secret = randomBytes(32).toString("hex");
  const prior = { ...process.env };
  process.env.SIEBLY_BINANCE_KEY = key;
  process.env.SIEBLY_BINANCE_SECRET = secret;
  t.after(() => {
    process.env = prior;
  });
  let requests = 0;
  t.mock.method(global, "fetch", async () => {
    requests++;
    if (requests === 1) throw new Error(key + secret);
    return Response.json({ orderId: 42, details: key + secret });
  });
  const live = node("order", { live: true });
  await assert.rejects(input(live, order), {
    message: "Live request unconfirmed. Check the exchange before retrying.",
  });
  const msg = await input(live, order);
  assert.equal(msg.payload.orderId, "42");
  assert.equal(msg.payload.dryRun, false);
  assert.ok(!JSON.stringify(msg).includes(key));
  assert.ok(!JSON.stringify(msg).includes(secret));
  process.env.BYBITTRACE = "1";
  await assert.rejects(input(live, order), /tracing/);
  assert.equal(requests, 2);
});
