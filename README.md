# node-red-contrib-siebly 0.1.0

Five Node-RED nodes for quotes, order books, recent trade streams, limit orders and cancellations. This package uses the Siebly SDKs because they are easy to use. The SDKs handle signing and retain their broker, referral and builder attribution.

> **Hyperliquid fee disclosure**
> Live trading uses perpetuals. On the first order or cancellation per client, the SDK attempts to set the `SIEBLY` referral. It checks builder approval and may automatically request approval in the background if configured with a main wallet. An approved order includes the Siebly builder code at **0.1%** of executed notional. Trading can proceed without the builder when approval is unavailable. An agent wallet cannot grant approval. Review the [SDK’s referral and builder behavior](https://github.com/sieblyio/hyperliquid-api#referral--builder-codes-4-fee-discount) before enabling live orders.

## Install from a checkout

Use Node.js 22 or later (24 recommended), npm and Node-RED 4 or later. These shell commands build the tarball and run a local Node-RED instance with a fresh user directory. Run them from the package root.

```sh
npm ci --no-fund --no-audit
npm pack
archive="$PWD/node-red-contrib-siebly-0.1.0.tgz"
userdir="$(mktemp -d)"
cd "$userdir"
npm init -y
npm install node-red@4 "$archive"
npx --no-install node-red --userDir "$userdir"
```

Open [the local editor](http://127.0.0.1:1880/) and look for the Siebly category. For an existing installation, run `npm install "$archive"` in its user directory and restart Node-RED. Once version 0.1.0 is published, the registry command is `npm install node-red-contrib-siebly@0.1.0`.

## Try an order offline

Connect **Inject → siebly order → Debug**. Leave **Live** unchecked, use Binance and `BTCUSDT`, and keep the quote cap at 10. Set the Inject payload type to JSON and enter the following value.

```json
{"side":"buy","price":"100","quantity":"0.1"}
```

Trigger the flow. This is the actual `msg.payload` captured with Node-RED 4.1.20 and its test helper. The example uses an arbitrary price and sends no exchange request.

```json
{"venue":"binance","symbol":"BTCUSDT","action":"order","dryRun":true,"side":"buy","price":"100","quantity":"0.1","notional":"10"}
```

## Node behavior

Choose the exchange and its native symbol in each node. Output goes to `msg.payload` and includes `venue` and `symbol`. Public market data is keyless and uses the SDKs' production endpoints.

| Node | Input | Output |
| --- | --- | --- |
| `siebly quote` | Any message | Best `bid` and `ask` prices from the book |
| `siebly book` | Any message | Up to 20 `bids` and `asks` per side as `[price, quantity]` string pairs |
| `siebly trades` | Starts automatically | One message per observed trade with `id`, `price` and `quantity` |
| `siebly order` | `side` of `buy` or `sell`, limit `price` and base `quantity` | Validated order, `notional`, `dryRun` and, on live acceptance, `orderId` |
| `siebly cancel` | `orderId` from the order output | `action`, `orderId` and `dryRun` |

The trade stream polls recent trades every five seconds by default (configurable from 1 to 3600). It emits the initial snapshot in venue order, remembers the last 5,000 IDs, backs off after errors and stops on close. Trades can be missed between polls or repeated after restart. Each stream has its own polling loop. Observe venue rate limits.

## Live order safeguards

- Both trading nodes default to a local preview. Only checking **Live** on that node and providing all required process environment variables enables private calls. Messages cannot select the account, exchange, symbol, cap or live mode. Hyperliquid trading output also includes `disclosure`.
- Limit orders only. Supply positive plain decimal strings with up to 18 digits on each side of the decimal point. The node checks `price × quantity` exactly before submission. The default cap is **10 quote units per order** and the hard maximum is **100**. For example, a BTC-USDT cap of 10 means 10 USDT. The limit applies to submitted notional. Fees, better sell fills, repeated orders and total exposure are outside this calculation. Venue precision and minimums still apply.
- Live cancellation requires a confirmed order ID recorded by this package for the same credentials, exchange and symbol. The process retains up to 10,000 records. A successful cancel removes the record. Concurrent duplicate cancels are rejected. After restart, credential rotation or eviction, use the exchange directly to manage earlier orders. A dry-run cancel checks ID syntax only.
- An acknowledgement does not guarantee final execution or cancellation. Route errors to a Catch node. If the result is uncertain, check the exchange before retrying. The nodes never retry a private request automatically.
- Provide credentials through the Node-RED process environment. Keep them out of messages, flow files and logs. Leave SDK request tracing disabled. Live mode rejects known SDK trace flags. There is no package telemetry or postinstall script.

## Venues and credentials

For each spot venue set `SIEBLY_<VENUE>_KEY` and `SIEBLY_<VENUE>_SECRET` using the uppercase venue ID, for example `SIEBLY_BINANCE_KEY` and `SIEBLY_BINANCE_SECRET`. Additional fields and the Hyperliquid exception are listed below. Use the credential format expected by the linked SDK.

| Venue ID | Example symbol | Live details | SDK |
| --- | --- | --- | --- |
| gateio | BTC_USDT | Spot | [gateio-api](https://www.npmjs.com/package/gateio-api) · [GitHub](https://github.com/sieblyio/gateio-api) |
| kucoin | BTC-USDT | Also `SIEBLY_KUCOIN_PASSPHRASE` | [kucoin-api](https://www.npmjs.com/package/kucoin-api) · [GitHub](https://github.com/sieblyio/kucoin-api) |
| coinbase | BTC-USD | Advanced Trade key name and signing key | [coinbase-api](https://www.npmjs.com/package/coinbase-api) · [GitHub](https://github.com/sieblyio/coinbase-api) |
| hyperliquid | BTC | Only `SIEBLY_HYPERLIQUID_PRIVATE_KEY` for perpetuals | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) · [GitHub](https://github.com/sieblyio/hyperliquid-api) |
| kraken | XBTUSD | Spot | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) · [GitHub](https://github.com/sieblyio/kraken-api) |
| htx | btcusdt | Also `SIEBLY_HTX_ACCOUNT_ID` | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) · [GitHub](https://github.com/sieblyio/htx-api) |
| binance | BTCUSDT | Spot | [binance](https://www.npmjs.com/package/binance) · [GitHub](https://github.com/sieblyio/binance) |
| bybit | BTCUSDT | Spot | [bybit-api](https://www.npmjs.com/package/bybit-api) · [GitHub](https://github.com/sieblyio/bybit-api) |
| okx | BTC-USDT | Also `SIEBLY_OKX_PASSPHRASE` | [okx-api](https://www.npmjs.com/package/okx-api) · [GitHub](https://github.com/sieblyio/okx-api) |
| bitget | BTCUSDT | Also `SIEBLY_BITGET_PASSPHRASE` | [bitget-api](https://www.npmjs.com/package/bitget-api) · [GitHub](https://github.com/sieblyio/bitget-api) |

## Development and verification

Run from the checkout. The prepare script builds TypeScript into CommonJS and copies the editor HTML. Offline tests mock the HTTP transport and exercise real SDK request construction, signing and attribution. Package verification requires `tar` and npm registry access.

```sh
npm ci --no-fund --no-audit
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
env -u RUN_LIVE_TESTS npm run test:live
```

Captured verification output, with npm banners omitted.

```text
PASS tarball contents and secret/path scan (8 files)
PASS isolated install and registration of five nodes
SKIP public production reads (set RUN_LIVE_TESTS=1 to enable)
```

For an authorized keyless production check, run the following command. It fetches a book and recent trades for every example symbol, prints PASS or FAIL per exchange, and exits nonzero on any failure. It never submits orders. No production results are claimed here.

```sh
RUN_LIVE_TESTS=1 npm run test:live
```

[MIT license](LICENSE)
