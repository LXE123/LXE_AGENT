import { expect, test } from "bun:test";
import { UI_TEXT } from "../../src/shared/i18n";
import { settingsMatches, settingsSearchIndex } from "../../src/desktop/settings-search";
import { setupState } from "./settings-fixture-data";

test.each(["zh", "en"] as const)("settings search resolves exact ERP names and provider links (%s)", language => {
  const text = UI_TEXT[language];
  const index = settingsSearchIndex(text, setupState().local_model_providers, false);
  const match = (page: keyof typeof index, term: string) => settingsMatches(index[page], term, [text.desktop.sectionTitles[page]]);
  expect(match("general", "language")[0]?.anchor).toBe("language");
  expect(match("general", "语言")[0]?.anchor).toBe("language");
  for (const query of ["动画", "扫光", "动效", "animations", "motion"]) {
    expect(match("appearance", query)[0]?.anchor).toBe("motion");
  }
  expect(match("erp", "雅仓")[0]?.erp).toBe("yacang");
  expect(match("erp", "yacang")[0]?.erp).toBe("yacang");
  expect(match("erp", text.desktop.integrationNames.mabang).map(item => item?.erp)).toEqual(["mabang"]);
  expect(match("models", "KiMi_Coding")[0]?.provider).toBe("kimi_coding");
  expect(match("models", "API key")[0]?.anchor).toBe("credentials");
  expect(match("models", "cache")).toEqual([]);
  expect(match("models", "auth.json")[0]?.anchor).toBe("storage");
  expect(match("ziniao", "驱动")[0]?.anchor).toBe("webdriver");
  expect(match("ziniao", text.desktop.ziniao.password)[0]?.anchor).toBe("ziniao-password");
  expect(settingsMatches(settingsSearchIndex(text, [], true).models, "cache", [])[0]?.anchor).toBe("cache");
});
