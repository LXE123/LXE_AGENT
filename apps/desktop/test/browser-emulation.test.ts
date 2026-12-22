import { expect, test } from "bun:test";
import { BrowserEmulation, fitViewport } from "../src/main/manual-tools/browser-emulation";
import type { Browser } from "../src/main/manual-tools/browsers";

const pane = { x: 50, y: 20, width: 480, height: 600, zoom: 1 };
const tablet = { width: 768, height: 1024 };
const phone = { width: 375, height: 812 };

test("fixed viewports shrink to fit and stay centered at the top", () => {
  expect(fitViewport(pane, { width: 1440, height: 900 })).toEqual({
    scale: 1 / 3, bounds: { x: 50, y: 20, width: 480, height: 300 },
  });
  expect(fitViewport(pane, phone).bounds).toEqual({ x: 152, y: 20, width: 277, height: 600 });
  expect(fitViewport(pane, { width: 200, height: 200 }).scale).toBe(1);
  const state = new BrowserEmulation();
  state.change({ width: 9999, height: 1 });
  expect(state.geometry().bounds).toMatchObject({ width: 1600, height: 1 });
});

test("agent sizes use a fixed width baseline, ignoring height changes and rebasing on zoom", () => {
  const state = new BrowserEmulation();
  state.change(tablet);
  state.change(phone, "run");
  expect(state.layout(pane)).toBe(false);
  expect(state.layout({ ...pane, height: 650 })).toBe(false);
  expect(state.layout({ ...pane, zoom: 2, width: 960 })).toBe(false);
  expect(state.layout({ ...pane, zoom: 2, width: 959 })).toBe(false);
  expect(state.takeViewportResetNotice("run")).toBeUndefined();
  expect(state.layout({ ...pane, zoom: 2, width: 958 })).toBe(true);
  expect(state.size).toMatchObject({ ...tablet, mobile: false, source: "user" });
  expect(state.takeViewportResetNotice("other")).toBeUndefined();
  expect(state.takeViewportResetNotice("run")).toEqual({ ...phone, mobile: true, source: "agent" });
  expect(state.takeViewportResetNotice("run")).toBeUndefined();
  state.change(null, "next");
  expect(state.size).toBeUndefined();
  expect(state.reset("run")).toBe(false);
  expect(state.reset("next")).toBe(true);
  expect(state.size).toMatchObject(tablet);
  const undo = state.change(phone, "last");
  state.change(null);
  undo();
  expect(state.reset("last")).toBe(false);
  expect(state.size).toBeUndefined();
});

test("reset notices follow the affected turn and expire on a new size, turn end or disconnect", () => {
  function resized() {
    const state = new BrowserEmulation();
    state.layout(pane);
    state.change(tablet, "run");
    state.layout({ ...pane, width: 520 });
    return state;
  }
  for (const turn of ["run", "other", undefined]) {
    const pending = resized();
    const undo = pending.change(phone);
    pending.reset(turn);
    undo();
    expect(!!pending.takeViewportResetNotice("run")).toBe(turn === "other");

    const active = new BrowserEmulation();
    active.change(tablet, "run");
    const rollback = active.change(phone);
    active.reset(turn);
    rollback();
    expect(active.size?.width).toBe(turn === "other" ? tablet.width : undefined);
  }

  const state = resized();
  state.reset("other");
  state.change(undefined, "run", "dark");
  const rollback = state.change(phone, "run");
  rollback();
  expect(state.takeViewportResetNotice("run")).toMatchObject(tablet);

  for (const expire of [
    (s: BrowserEmulation) => s.change(phone),
    (s: BrowserEmulation) => s.change(phone, "run"),
    (s: BrowserEmulation) => s.change(null, "run"),
    (s: BrowserEmulation) => s.reset("run"),
    (s: BrowserEmulation) => s.reset(),
  ]) {
    const pending = resized();
    expire(pending);
    expect(pending.takeViewportResetNotice("run")).toBeUndefined();
  }
});

test("a queued turn reset still restores the manual viewport after a failed agent resize", async () => {
  const state = new BrowserEmulation();
  const lifetime = new AbortController();
  const entered = Promise.withResolvers<void>();
  const blocked = Promise.withResolvers<void>();
  const widths: number[] = [];
  const tab = {
    view: { setBounds() {}, webContents: { debugger: {
      async sendCommand(method: string, params: { width: number }) {
        expect(method).toBe("Emulation.setDeviceMetricsOverride");
        widths.push(params.width);
        if (params.width === 1000) {
          entered.resolve();
          await blocked.promise;
        }
      },
    } } },
    cdp: { connected: true, ensure: async () => ({ lifetime: lifetime.signal }) },
  } as unknown as Browser;
  state.change(tablet);
  await state.sync(tab, true);
  state.change({ width: 900, height: 800 }, "run");
  await state.sync(tab, true);
  const rollback = state.change({ width: 1000, height: 900 }, "run");
  const agent = state.sync(tab, true).catch(error => { rollback(); throw error; });
  await entered.promise;
  expect(state.reset("run")).toBe(true);
  const reset = state.sync(tab, false);
  const failure = new Error("fixture rejected resize");
  blocked.reject(failure);
  await Promise.all([expect(agent).rejects.toBe(failure), reset]);
  expect(widths).toEqual([768, 900, 1000, 900, 768]);
  expect(state.size).toMatchObject({ ...tablet, source: "user" });
  expect(state.syncing).toBe(false);
});

test("detaching CDP expires applied metrics and media without forgetting the requested viewport", async () => {
  const state = new BrowserEmulation();
  const lifetime = new AbortController();
  let connections = 0;
  const tab = {
    view: { setBounds() {}, webContents: { debugger: { async sendCommand() {} } } },
    cdp: { connected: true, ensure: async () => { connections++; return { lifetime: lifetime.signal }; } },
  } as unknown as Browser;
  state.layout(pane);
  state.change(tablet, "run");
  const undoScheme = state.change(undefined, undefined, "dark");
  await state.sync(tab, true);
  expect(state.scale).toBeLessThan(1);
  lifetime.abort();
  expect(state.scale).toBe(1);
  expect(state.needsSync).toBe(true);
  state.reset("run");
  undoScheme();
  expect(state.needsSync).toBe(false);
  await state.sync(tab, true);
  expect(connections).toBe(1);
});

test("a partial CDP failure restores metrics, preserves the actual error and allows retry", async () => {
  const state = new BrowserEmulation();
  const commands: string[] = [];
  const lifetime = new AbortController();
  const tab = {
    view: { setBounds() {}, webContents: { debugger: {
      async sendCommand(method: string) {
        commands.push(method);
        if (commands.length === 2) throw new Error("fixture rejected media");
      },
    } } },
    cdp: { connected: false, ensure: async () => ({ lifetime: lifetime.signal }) },
  } as unknown as Browser;
  const undo = state.change(tablet, "run", "dark");
  await state.sync(tab, false);
  expect(commands).toEqual([]);
  await expect(state.sync(tab, true)).rejects.toThrow("fixture rejected media");
  undo();
  expect(state.active).toBe(false);
  expect(commands).toEqual(["Emulation.setDeviceMetricsOverride", "Emulation.setEmulatedMedia",
    "Emulation.clearDeviceMetricsOverride", "Emulation.setEmulatedMedia"]);
  state.change(tablet);
  await state.sync(tab, true);
  expect(commands.length).toBe(5);
  await state.sync(tab, true);
  expect(commands.length).toBe(5);
});
