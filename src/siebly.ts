import type { Node, NodeAPI, NodeDef } from "node-red";
import { InputError, market, Market, disclosure } from "./safety";
import { client } from "./venues";
import { trader } from "./orders";

interface Config extends NodeDef, Market {
  live?: boolean;
  cap?: string;
  interval?: number | string;
}

function stream(node: Node, config: Config) {
  const pair = market(config);
  const interval = Number(config.interval ?? 5);
  if (!Number.isInteger(interval) || interval < 1 || interval > 3600)
    throw new InputError("Polling interval must be 1–3600 seconds");
  const api = client(pair);
  const seen = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let delay = interval;
  node.on("close", () => {
    closed = true;
    clearTimeout(timer);
  });
  async function poll() {
    try {
      const rows = await api.trades();
      if (closed) return;
      for (const row of rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        if (seen.size > 5000) seen.delete(seen.values().next().value!);
        node.send({ payload: { ...pair, ...row } });
      }
      delay = interval;
      node.status({ fill: "green", shape: "dot", text: "polling" });
    } catch {
      if (closed) return;
      delay = Math.max(interval, Math.min(delay * 2, 60));
      node.status({
        fill: "red",
        shape: "ring",
        text: "trade read failed, retrying",
      });
    }
    if (!closed) timer = setTimeout(poll, delay * 1000);
  }
  void poll();
}

function handler(kind: "quote" | "book" | "order" | "cancel", config: Config) {
  const pair = market(config);
  if (kind === "order" || kind === "cancel")
    return trader(pair, kind, config.live === true, config.cap);
  const api = client(pair);
  return async () => {
    const depth = await api.book();
    if (kind === "quote")
      return { ...pair, bid: depth.bids[0][0], ask: depth.asks[0][0] };
    return { ...pair, ...depth };
  };
}

export = function register(RED: NodeAPI) {
  for (const kind of ["quote", "book", "order", "cancel"] as const) {
    RED.nodes.registerType(
      "siebly " + kind,
      function (this: Node, config: Config) {
        RED.nodes.createNode(this, config);
        const trading = kind === "order" || kind === "cancel";
        const live = trading && config.live === true;
        if (trading)
          this.status({
            fill: live ? "red" : "grey",
            shape: live ? "dot" : "ring",
            text: live ? "LIVE" : "dry run",
          });
        if (live && config.venue === "hyperliquid") this.warn(disclosure);
        let run: ReturnType<typeof handler> | undefined;
        this.on("input", async (msg, send, done) => {
          try {
            run ??= handler(kind, config);
            msg.payload = await run(msg.payload);
            send(msg);
            done();
          } catch (error) {
            const reason =
              error instanceof InputError
                ? error.message
                : live
                  ? "Live request unconfirmed. Check the exchange before retrying."
                  : "Market data request failed";
            done(new Error(reason));
          }
        });
      },
    );
  }
  RED.nodes.registerType(
    "siebly trades",
    function (this: Node, config: Config) {
      RED.nodes.createNode(this, config);
      try {
        stream(this, config);
      } catch {
        this.status({
          fill: "red",
          shape: "ring",
          text: "invalid stream configuration",
        });
      }
    },
  );
};
