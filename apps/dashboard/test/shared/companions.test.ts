import { expect, test } from "bun:test";
import { changeCompanion, initialCompanions, loadCompanions, SHAPES } from "../../src/shared/companions";

test("rotation advances on new chats, keeps drafts and restores a session's own shape", () => {
  let state = changeCompanion(initialCompanions, { type: "enter", id: "0", origin: "carry" });
  expect(state.selected).toBe("x");
  const seen = new Set([state.selected]);
  for (let i = 1; i < 6; ++i) {
    state = changeCompanion(state, { type: "enter", id: String(i), origin: "create" });
    seen.add(state.selected);
  }
  expect(seen).toEqual(new Set(SHAPES));
  state = changeCompanion(state, { type: "enter", id: "0", origin: "resume" });
  expect(state.selected).toBe("x");
  state = changeCompanion(state, { type: "choose", shape: "flower" });
  state = changeCompanion(state, { type: "enter", id: "new", origin: "create" });
  expect(state.selected).toBe("comma");
  expect(changeCompanion(state, { type: "enter", id: "0", origin: "resume" }).selected).toBe("flower");
  expect(changeCompanion(state, { type: "forget", id: "0" }).recent.some(a => a.id === "0")).toBe(false);
});

test("fixed mode wins over past assignments and outfit changes are isolated and persistent", () => {
  let state = changeCompanion(initialCompanions, { type: "enter", id: "a", origin: "carry" });
  state = changeCompanion(state, { type: "enter", id: "b", origin: "create" });
  state = changeCompanion(state, { type: "choose", shape: "pudding" });
  state = changeCompanion(state, { type: "mode", mode: "fixed" });
  state = changeCompanion(state, { type: "style", look: { eyes: "smile" } });
  state = changeCompanion(state, { type: "style", look: { color: "pink" } });
  state = changeCompanion(state, { type: "motion", enabled: false });
  expect(state.looks.pudding).toEqual({ eyes: "smile", color: "pink" });
  expect(state.looks.x).toEqual(initialCompanions.looks.x);
  const restored = loadCompanions({ getItem: () => JSON.stringify(state) });
  expect(restored).toEqual(state);
  for (const origin of ["resume", "create", "carry"] as const) {
    expect(changeCompanion(restored, { type: "enter", id: "a", origin }).selected).toBe("pudding");
  }
});

test("bad or unavailable storage falls back safely and session history stays bounded", () => {
  expect(loadCompanions({ getItem() { throw new Error("denied"); } })).toEqual(initialCompanions);
  expect(loadCompanions({ getItem: () => "{" })).toEqual(initialCompanions);
  expect(loadCompanions({ getItem: () => JSON.stringify({
    selected: "unknown", looks: { e: { color: "purple", eyes: "smile" } }, recent: [null, { id: 1 }],
  }) })).toEqual(initialCompanions);
  let state = initialCompanions;
  for (let i = 0; i < 150; i++) state = changeCompanion(state, { type: "enter", id: String(i), origin: "create" });
  expect(state.recent).toHaveLength(128);
  expect(state.recent[0].id).toBe("149");
});
