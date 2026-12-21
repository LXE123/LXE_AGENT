import { expect, test } from "bun:test";
import { parseManualToolCall, parseDashboardRpcCall } from "../src";
test("manual tool inputs validate bounded terminal writes, dimensions, browser layout and commands", () => {
  const input = { sessionId: "s", id: "tool" };
  expect(parseDashboardRpcCall({ operation: "sessions.create", input: { workspace_id: "workspace" } })).toMatchObject({ operation: "sessions.create" });
  expect(() => parseManualToolCall({ operation: "terminal.create", input: { ...input, cols: 0, rows: 24 } })).toThrow("cols");
  expect(() => parseManualToolCall({ operation: "terminal.write", input: { ...input, data: "界".repeat(22000) } })).toThrow("65536");
  expect(parseManualToolCall({ operation: "browser.mount", input }).operation).toBe("browser.mount");
  const change = (action: unknown, current: unknown = "shared") =>
    parseManualToolCall({ operation: "browser.changeStorage", input: { ...input, current, action } });
  for (const action of ["shared", "session", "temporary", "clearAll"]) {
    expect(change(action).operation).toBe("browser.changeStorage");
  }
  expect(() => change("clear")).toThrow("storage");
  for (const mode of ["session", "temporary"]) expect(change("clear", mode).operation).toBe("browser.changeStorage");
  for (const invalid of ["all", "workspace", ["shared"], null, "../other", 0]) {
    expect(() => change(invalid)).toThrow("storage");
    expect(() => change("clear", invalid)).toThrow("storage");
  }
  const layout = { x: 1.5, y: 0, width: 300, height: 250, radius: 10, mode: "live" };
  const place = (data: unknown, viewId = 1) => parseManualToolCall({ operation: "browser.layout", input: { ...input, viewId, layout: data } });
  expect(() => place(layout, 0)).toThrow("view");
  for (const mode of [null, "unknown", ["live"], false]) expect(() => place({ ...layout, mode })).toThrow("layout");
  for (const mode of ["live", "menu", "capture", "covered", "hidden"]) expect(place({ ...layout, mode }).operation).toBe("browser.layout");
  for (const width of [NaN, Infinity, -2, "42", 1e9]) expect(() => place({ ...layout, width })).toThrow("width");
  expect(place(layout).operation).toBe("browser.layout");
  expect(() => parseManualToolCall({ operation: "browser.command", input: { ...input, command: "executeJavaScript" } })).toThrow("command");
  expect(place(null).operation).toBe("browser.layout");
  const viewport = (size: unknown) => parseManualToolCall({ operation: "browser.viewport", input: { ...input, size } });
  expect(viewport(null).operation).toBe("browser.viewport");
  expect(viewport({ width: 375, height: 812 }).operation).toBe("browser.viewport");
  for (const size of [undefined, {}, { width: 1, height: 0 }, { width: 1.5, height: 1 }, { width: 10000, height: 1 }]) {
    expect(() => viewport(size)).toThrow("viewport");
  }
  expect(() => parseManualToolCall({ operation: "terminal.get", input: { id: "x" } })).toThrow("sessionId");
});
