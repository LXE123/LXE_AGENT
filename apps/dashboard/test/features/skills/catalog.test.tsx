import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SkillPayload, UserSkillPayload } from "@lxe/desktop-protocol";
import { mergeSkillCatalog, isManagedSkill } from "../../../src/features/skills/catalog";
import { SkillTypeCatalogContext } from "../../../src/shared/skill-type-catalog";
import { SkillsView } from "../../../src/features/skills/view";
import { groupSkillsByType } from "../../../src/shared/format";
import { I18nContext, UI_TEXT } from "../../../src/shared/i18n";

const official: SkillPayload = { name: "duplicate", description: "Official", type: "default", source: "repository",
  location: "/official/duplicate/SKILL.md", references: [] };
const user: UserSkillPayload = { ...official, source: "user", type: "amazon_fba", id: "managed-id", version: "v1",
  location: "/user/duplicate/SKILL.md", enabled: true, available: false, unavailable_reason: "shadowed", diagnostics: [] };

test("merges by location while preserving same-name identities, unavailable entries and original types", () => {
  const disabled = { ...user, id: "disabled-id", location: "/user/disabled/SKILL.md", name: "disabled", enabled: false };
  const broken = { ...user, id: "broken-id", location: "/user/broken/SKILL.md", name: "broken", unavailable_reason: "invalid YAML" };
  const merged = mergeSkillCatalog([official, official, user], [user, disabled, broken]);
  expect(merged).toHaveLength(4);
  expect(merged.filter(skill => skill.name === "duplicate")).toHaveLength(2);
  const groups = groupSkillsByType(merged, UI_TEXT.zh);
  expect(groups.map(group => [group.type, group.skills.length])).toEqual([["default", 1], ["amazon_fba", 3]]);
  expect(merged.find(isManagedSkill)).toBe(user);
  expect(user.type).toBe("amazon_fba");
});

test("both languages render managed skills in their own type group with status and no card management actions", () => {
  const typeCatalog = [{ id: "default", name_zh: "办公", name_en: "Office work", description: "", sort_order: 0 }];
  for (const language of ["zh", "en"] as const) {
    const t = UI_TEXT[language];
    const html = renderToStaticMarkup(<I18nContext.Provider value={t}>
      <SkillTypeCatalogContext.Provider value={typeCatalog}>
        <SkillsView skills={[official, user]} userSkills={[user]} commands={[]} onOpen={() => {}} onOpenUser={() => {}} />
      </SkillTypeCatalogContext.Provider>
    </I18nContext.Provider>);
    expect(html.match(/<button [^>]*class="catalog-item catalog-item-action"/g)).toHaveLength(2);
    expect(html).toContain(language === "zh" ? "<h2>办公</h2>" : "<h2>Office work</h2>");
    expect(html).toContain(language === "zh" ? "<h2>amazon_fba · 未登记</h2>" : "<h2>amazon_fba · Unregistered</h2>");
    expect(html).toContain(t.userSkills.unavailable);
    expect(html).not.toContain(t.userSkills.delete);
    expect(html).not.toContain(t.userSkills.use);
    expect(html).not.toContain('role="switch"');
  }
});

test("an empty managed directory introduces no extra section or blank card", () => {
  const html = renderToStaticMarkup(<SkillsView skills={[official]} userSkills={[]} commands={[]} onOpen={() => {}} />);
  expect(html.match(/class="toolset-section catalog-section"/g)).toHaveLength(1);
  expect(html.match(/<button [^>]*class="catalog-item catalog-item-action"/g)).toHaveLength(1);
});
