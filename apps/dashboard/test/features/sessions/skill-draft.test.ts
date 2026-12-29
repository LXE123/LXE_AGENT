import { expect, test } from "bun:test";
import { appendComposerDraftPrompt, formatSkillInsertion, takeDraftFocus } from "../../../src/features/sessions/composer-draft";
import { ConversationDisplayController } from "../../../src/features/sessions/display-controller";

test("skill clicks append to the new-conversation draft without sending or overwriting another draft", () => {
  const data = new Map<string, string>([["lxe.composer-draft.existing", "unfinished existing task"]]);
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, text: string) => { data.set(key, text); } };
  const display = new ConversationDisplayController(); display.select("blank-skill-first");
  const key = display.getSnapshot().viewKey;
  appendComposerDraftPrompt(storage, key, "my unfinished new task");
  appendComposerDraftPrompt(storage, key, formatSkillInsertion("weekly-report")!, true);
  const next = "my unfinished new task\n\n/weekly-report ";
  expect(data.get(`lxe.composer-draft.${key}`)).toBe(next);
  expect(takeDraftFocus("existing", next)).toBe(false);
  expect(takeDraftFocus(key, "my unfinished new task")).toBe(false);
  expect(takeDraftFocus(key, next)).toBe(true);
  expect(takeDraftFocus(key, next)).toBe(false);
  expect(data.get("lxe.composer-draft.existing")).toBe("unfinished existing task");
  expect(display.getSnapshot().pending).toEqual([]);
  expect(display.getSnapshot().sessionId).toBe("blank-skill-first");
  // Merely reading the display during a re-render cannot insert a second reference.
  display.getSnapshot(); display.getSnapshot();
  expect(data.get(`lxe.composer-draft.${key}`)).toBe(next);
});

test("returning from another session restores the unsent new draft before adding a skill", () => {
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, text: string) => { data.set(key, text); } };
  const display = new ConversationDisplayController(); display.select("blank-skill-return");
  const draftKey = display.getSnapshot().viewKey;
  appendComposerDraftPrompt(storage, draftKey, "Already written");
  display.select("another-session");
  display.select(draftKey);
  appendComposerDraftPrompt(storage, display.getSnapshot().viewKey, formatSkillInsertion("周报-v1")!, true);
  expect(data.get(`lxe.composer-draft.${draftKey}`)).toBe("Already written\n\n/周报-v1 ");
  expect(display.getSnapshot().pending).toEqual([]);
});

test("invalid names cannot silently reference a different skill", () => {
  expect(formatSkillInsertion("weekly-report old")).toBeUndefined();
  expect(formatSkillInsertion("新技能\n/weekly-report")).toBeUndefined();
});
