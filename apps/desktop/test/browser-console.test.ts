import { expect, test } from "bun:test";
import { BrowserConsole } from "../src/main/manual-tools/browser-console";
import { BrowserNetwork } from "../src/main/manual-tools/browser-network";

const origin = "https://www.example.com";
const frame = { id: "main", loaderId: "first", url: origin };
function fixture(floodedUntil = 0) {
  const network = new BrowserNetwork();
  network.navigate(frame);
  const logs = new BrowserConsole(network, floodedUntil);
  const timestamp = Date.now() + 1;
  const context = (id: number, frameId: string, source = origin, isDefault = true) =>
    logs.event("Runtime.executionContextCreated", { context: { id, origin: source, uniqueId: "ctx-" + id, auxData: { frameId, isDefault } } });
  context(1, frame.id);
  const send = (value: string, executionContextId = 1, type = "log", time = timestamp) =>
    logs.event("Runtime.consoleAPICalled", { timestamp: time, executionContextId, type, args: [{ value }] });
  const navigate = (url: string) => {
    network.navigate({ ...frame, url, loaderId: "next" });
    logs.event("Page.frameNavigated", {});
  };
  return { logs, context, send, navigate, timestamp };
}

test("console scopes main worlds and browser diagnostics to the current page and rejects replay", () => {
  const { logs, context, send, navigate, timestamp } = fixture();
  context(2, "child");
  context(3, "main", origin, false);
  context(4, "main", "https://api.example.com");
  send("pre-connection", 1, "log", timestamp - 1000);
  for (let id = 2; id <= 5; id++) send("wrong frame", id);
  send("main page");
  logs.event("Log.entryAdded", { entry: { timestamp, url: origin + ":8080", text: "wrong port", level: "error" } });
  logs.event("Log.entryAdded", { entry: { timestamp, url: origin, networkRequestId: "unknown", text: "bad id", level: "error" } });
  expect(logs.list(origin, {}, []).messages.map(m => m.text)).toEqual(["main page"]);
  expect(logs.mainContext("main")).toBe("ctx-1");
  logs.event("Runtime.executionContextDestroyed", { executionContextId: 1 });
  send("old page");
  navigate(origin + "/new");
  expect(logs.list(origin, {}, []).messages).toMatchObject([{ text: "main page", earlierLoad: true }]);
  expect(() => logs.list("https://api.example.com", {}, [])).toThrow("current page");
  navigate("https://api.example.com");
  navigate(origin);
  expect(logs.list(origin, {}, []).total).toBe(0);
  logs.event("Runtime.executionContextsCleared", {});
  expect(logs.mainContext("child")).toBeUndefined();
});

test("console redacts before matching, keeps sampled values masked, and schedules release even for excluded objects", () => {
  const { logs, send, timestamp } = fixture();
  send("field-value token=secretValue https://example.com/?privateData#fragment");
  expect(logs.list(origin, { pattern: "field-value" }, ["field-value"]).total).toBe(0);
  expect(logs.list(origin, {}, []).messages[0]?.text).toBe("█ token=[redacted] https://example.com/?[redacted]");
  expect(logs.event("Runtime.consoleAPICalled", { executionContextId: 7, timestamp, args: [{ objectId: "hidden" }] })).toBe("release");
  expect(logs.event("Runtime.exceptionThrown", { timestamp, exceptionDetails: { text: "Uncaught", executionContextId: 1,
    exception: { objectId: "err", subtype: "error", description: "TypeError: invalid input" } } })).toBe("release");
  expect(logs.list(origin, { onlyErrors: true }, []).messages).toMatchObject([{ level: "error", text: "Uncaught TypeError: invalid input" }]);
});

test("console limits records and text independently and returns latest literal matches in order", () => {
  const { logs, send } = fixture();
  for (let i = 1; i <= 502; i++) send("Record." + i, 1, i % 10 ? "log" : "error");
  const latest = logs.list(origin, {}, []);
  expect(latest).toMatchObject({ total: 500, dropped: 2 });
  expect(latest.messages.length).toBe(50);
  expect(latest.messages[0]?.text).toBe("Record.453");
  expect(logs.list(origin, { pattern: "Record.1", onlyErrors: true, limit: 2 }, []).messages.map(m => m.text))
    .toEqual(["Record.180", "Record.190"]);
  const long = "x".repeat(8001);
  for (let i = 0; i < 251; i++) send(long);
  const result = logs.list(origin, { limit: 200 }, []);
  expect(result).toMatchObject({ total: 250, dropped: 503 });
  expect(result.messages.length).toBe(200);
  expect(result.messages.every(m => m.text.length === 8000 && m.truncated)).toBe(true);
  send("x".repeat(7999) + "😊");
  expect(logs.list(origin, { limit: 1 }, []).messages[0]?.text.length).toBe(7999);
});

test("the rate window follows Chromium timestamps even when the debugger drains a backlog", () => {
  const { send, timestamp } = fixture(Infinity);
  for (let i = 0; i < 5000; i++) send("previous", 1, "log", timestamp + i);
  expect(send("first", 1, "log", timestamp + 5000)).toBeUndefined();
  for (let i = 1; i < 5000; i++) send("burst", 1, "log", timestamp + 5000 + i);
  expect(send("last", 1, "log", timestamp + 9999)).toBe("flood");
});

test("a recent flood lowers the threshold only during its cooldown", () => {
  for (const [until, limit] of [[0, 40_000], [Infinity, 5_000], [performance.now() - 1, 40_000]] as const) {
    const { send } = fixture(until);
    let events = 0;
    while (events <= limit && send("spam") !== "flood") events++;
    expect(events).toBe(limit);
  }
});
