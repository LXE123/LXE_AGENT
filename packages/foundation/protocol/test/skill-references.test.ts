import { expect, test } from "bun:test";
import { activeSkillToken, skillReference, skillReferences } from "../src/skill-references";

test("slash search accepts partial Chinese and mixed names but requires a token boundary", () => {
  expect(activeSkillToken.exec("请用 /多件装-Sk")?.[2]).toBe("多件装-Sk");
  expect(activeSkillToken.exec("/")?.[2]).toBe("");
  expect(activeSkillToken.test("https://example.com/主图")).toBe(false);
});

test("skill spans include the slash and use composer string offsets", () => {
  const text = "📦 /商品精修\n/多件装主图生成-skill-v1-1 /office-xlsx";
  expect(skillReference.test(text)).toBe(true);
  const refs = [...skillReferences(text)];
  expect(refs.map(ref => ref.name)).toEqual(["商品精修", "多件装主图生成-skill-v1-1", "office-xlsx"]);
  for (const ref of refs) expect(text.slice(ref.start, ref.end)).toBe("/" + ref.name);
  expect(skillReference.test("/商品/图片 /商品.png /商品。 /商品--图 /ABC /商品_图")).toBe(false);
});
