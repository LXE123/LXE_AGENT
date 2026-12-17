import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { skillDisplayName } from "../../src/shared/skill-labels";
import { I18nContext, UI_TEXT, type Language } from "../../src/shared/i18n";
import { SkillsView } from "../../src/features/skills/view";
import type { SkillPayload } from "../../src/api/payloads";

const skill: SkillPayload = {
  name: "fba-shipment-create", name_zh: "创建货件", type: "amazon_fba", description: "Shipment workflow",
  references: [], location: "/skills/fba-shipment-create/SKILL.md",
};

describe("official skill labels", () => {
  test("uses official names by locale and safely preserves unknown identities", () => {
    expect(skillDisplayName(skill.name, "zh", skill.name_zh)).toBe("创建货件");
    expect(skillDisplayName(skill.name, "zh-CN", skill.name_zh)).toBe("创建货件");
    expect(skillDisplayName(skill.name, "en", skill.name_zh)).toBe(skill.name);
    expect(skillDisplayName("mabang-delivery-export", "zh")).toBe("FBA 发货单下载");
    for (const name of ["future-skill", "retired-unknown", "toString", "__proto__"]) {
      expect(skillDisplayName(name, "zh")).toBe(name);
    }
  });

  test("renders only supplied skills across old and new client inventories", () => {
    const b = { ...skill, name: "fba-restock-workbook-create", name_zh: "备货单生成", location: "/skills/fba-restock-workbook-create/SKILL.md" };
    const c = { ...skill, name: "amazon-replenishment", name_zh: "亚马逊备货", location: "/skills/amazon-replenishment/SKILL.md" };
    for (const [inventory, absent] of [[ [skill, b], c ], [ [skill, c], b ]] as const) {
      const html = renderToStaticMarkup(<SkillsView skills={[...inventory]} commands={[]} onOpen={() => undefined} />);
      for (const item of inventory) expect(html).toContain(item.name_zh!);
      expect(html).not.toContain(absent.name_zh!);
    }
  });

  test("renders card names in the selected locale, retaining the English identity", () => {
    for (const locale of ["zh", "en", "zh"] satisfies Language[]) {
      const html = renderToStaticMarkup(
        <I18nContext.Provider value={UI_TEXT[locale]}>
          <SkillsView skills={[skill]} commands={[]} onOpen={() => undefined} />
        </I18nContext.Provider>,
      );
      expect(html).toContain(`<h3 title="${skill.name}">${UI_TEXT[locale].skillDisplayName(skill.name, skill.name_zh)}</h3>`);
    }
  });
});
