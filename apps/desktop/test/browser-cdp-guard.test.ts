import { expect, test } from "bun:test";
import { BrowserHeapGuard } from "../src/main/manual-tools/browser-cdp-guard";

test("heap pressure releases current sessions once per cooldown, even after the last connection leaves", () => {
  let now = 100;
  const guard = new BrowserHeapGuard(() => now);
  const resets: string[] = [];
  const attach = (id: string) => {
    const stop = guard.track(() => { resets.push(id); stop(); });
    return stop;
  };
  guard.check(1_500_000_000);
  expect(guard.coolingDown).toBe(false);
  attach("already closed")();
  attach("one");
  attach("two");
  guard.check(1_499_999_999);
  expect(resets).toEqual([]);
  guard.check(1_500_000_000);
  expect(resets).toEqual(["one", "two"]);
  attach("on demand");
  now += 599_999;
  expect(guard.coolingDown).toBe(true);
  guard.check(2_000_000_000);
  expect(resets).toHaveLength(2);
  now++;
  expect(guard.coolingDown).toBe(false);
  guard.check(1_500_000_000);
  expect(resets).toEqual(["one", "two", "on demand"]);
});
