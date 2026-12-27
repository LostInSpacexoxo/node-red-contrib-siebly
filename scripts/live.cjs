const { symbols } = require("../dist/safety");
const { client } = require("../dist/venues");

async function probe() {
  if (process.env.RUN_LIVE_TESTS !== "1") {
    console.log(
      "SKIP public production reads (set RUN_LIVE_TESTS=1 to enable)",
    );
    return;
  }
  for (const [venue, symbol] of Object.entries(symbols)) {
    try {
      const api = client({ venue, symbol });
      const { bids, asks } = await api.book();
      const trades = await api.trades();
      if (!trades.length) throw new Error("No trades");
      console.log(
        "PASS",
        venue,
        symbol,
        "bid",
        bids[0][0],
        "ask",
        asks[0][0],
        "trades",
        trades.length,
      );
    } catch {
      console.log("FAIL", venue, symbol, "public book or trades unavailable");
      process.exitCode = 1;
    }
  }
}
if (require.main === module) void probe();
module.exports = probe;
