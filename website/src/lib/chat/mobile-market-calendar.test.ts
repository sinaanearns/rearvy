import assert from "node:assert/strict";
import test from "node:test";
import { detectMobileMarketCalendarIntent } from "./mobile-market-calendar";

test("stock performance asks for a ticker and accepts it on the next turn", () => {
  const request = "How’s my stock going?";
  assert.deepEqual(detectMobileMarketCalendarIntent(request), { kind: "market", symbol: null, timeframe: "D1" });
  assert.deepEqual(detectMobileMarketCalendarIntent("RELIANCE.NS", request), { kind: "market", symbol: "RELIANCE.NS", timeframe: "D1" });
  assert.deepEqual(detectMobileMarketCalendarIntent("How is AAPL doing?"), { kind: "market", symbol: "AAPL", timeframe: "D1" });
  assert.deepEqual(detectMobileMarketCalendarIntent("Show the $nvda weekly chart"), { kind: "market", symbol: "NVDA", timeframe: "W1" });
});

test("upcoming meetings and market reads preserve other conversation paths", () => {
  assert.deepEqual(detectMobileMarketCalendarIntent("What meetings do I have coming up?"),
    { kind: "calendar", period: "upcoming", immediate: false });
  assert.deepEqual(detectMobileMarketCalendarIntent("When is my next meeting tomorrow?"),
    { kind: "calendar", period: "tomorrow", immediate: true });
  for (const text of [
    "Show the BTC/USD chart", "Buy AAPL stock", "What do we have in stock?",
    "Show my sales chart", "Cancel my next meeting", "Show my calendar from last week",
  ]) assert.equal(detectMobileMarketCalendarIntent(text), null, text);
});
