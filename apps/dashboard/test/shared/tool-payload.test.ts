import { describe, expect, test } from "bun:test";

import { splitContentBlocks } from "../../src/shared/content";
import { languageForPath, normalizeCodeLanguage } from "../../src/shared/ui/code-block";

describe("splitContentBlocks", () => {
  test("keeps a tool result's newlines real instead of escaping them", () => {
    const content = [{ type: "text", text: "status: completed\nexit_code: 0" }];

    // The regression this guards: JSON.stringify turns the block's newlines
    // into literal backslash-n and the output arrives as one unreadable wall.
    expect(JSON.stringify(content)).toContain("\\n");
    expect(splitContentBlocks(content).text).toBe("status: completed\nexit_code: 0");
    expect(splitContentBlocks(content).text).not.toContain("\\n");
  });

  test("hands back non-text blocks rather than dropping them", () => {
    const image = { type: "image", source: { data: "…" } };
    const { text, residual } = splitContentBlocks([{ type: "text", text: "ok" }, image]);

    expect(text).toBe("ok");
    expect(residual).toEqual([image]);
  });

  test("passes a plain string straight through", () => {
    expect(splitContentBlocks("plain output")).toEqual({ text: "plain output", residual: [] });
  });

  test("treats a bare object as residue so nothing is silently lost", () => {
    expect(splitContentBlocks({ unexpected: true })).toEqual({
      text: "",
      residual: [{ unexpected: true }],
    });
  });
});

describe("languageForPath", () => {
  test("maps registered extensions and stays quiet about the rest", () => {
    expect(languageForPath("apps/dashboard/src/view.tsx")).toBe("typescript");
    expect(languageForPath("python/lxeskill/catalog.json")).toBe("json");
    expect(languageForPath("scripts/wt-claim.sh")).toBe("bash");
    // An unknown extension must resolve to "", which renders as plain text —
    // guessing a grammar would only mis-colour the file.
    expect(languageForPath("db/agent.sqlite3")).toBe("");
    expect(languageForPath("LICENSE")).toBe("");
    expect(languageForPath("")).toBe("");
  });
});

describe("normalizeCodeLanguage", () => {
  test("maps common Markdown fence aliases onto registered grammars", () => {
    expect(normalizeCodeLanguage("python")).toBe("python");
    expect(normalizeCodeLanguage("py")).toBe("python");
    expect(normalizeCodeLanguage("js")).toBe("javascript");
    expect(normalizeCodeLanguage("ts")).toBe("typescript");
    expect(normalizeCodeLanguage("shell")).toBe("bash");
    expect(normalizeCodeLanguage("unknown-language")).toBe("");
  });
});
