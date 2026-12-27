# Siebly nodes 0.1.0

## Goal
Provide Node-RED quote, order book, trade stream, limit order and cancel nodes for the ten requested SDKs.

## Decisions
- Use typed SDK clients for public and private requests, with venue-native symbols, spot markets and Hyperliquid perpetuals. Stream recent public trades with bounded deduplication and stop on close.
- Dry-run by default. Only literal live configuration and environment credentials permit private calls. Validate exact decimal inputs against a per-order quote cap (default 10, maximum 100). Keep a process-local ownership record scoped to account, venue and symbol. Fail closed after restart.
- Preserve SDK attribution and disclose Hyperliquid referral, builder fees and approval behavior. Suppress raw SDK errors.
- Ship compiled JavaScript and editor HTML. No telemetry or install hooks beyond the source build in prepare.

## Acceptance and tests
Exercise node lifecycle, invalid requests, caps, ownership, public data and signed attribution through offline SDK transport fixtures for every venue. Typecheck, build, lint, test, pack, scan and install in isolation. Document reproducible commands and captured offline output. Provide an opt-in public production probe with per-venue PASS/FAIL. Exercise its disabled path here because the standing rules forbid production API access.
