// Slash gesture adapted from DeepSeek Harness tool-skill (MIT).
// Search accepts incomplete names and capitals. Invocation requires a whole,
// canonical token, then each consumer checks its own enabled skill catalog.
export const activeSkillToken = /(?:^|\s)(\/([\p{L}\p{N}-]*))$/u;
export const skillToken = /\/(?=\S{1,64}(?:\s|$))[\p{Ll}\p{Lo}\p{Lm}\p{N}]+(?:-[\p{Ll}\p{Lo}\p{Lm}\p{N}]+)*(?=\s|$)/u;
export const skillReference = new RegExp("(^|\\s)(" + skillToken.source + ")", "u");
const allReferences = new RegExp(skillReference, "gu");
const completeToken = new RegExp("^" + skillToken.source + "$", "u");

// A generated slash command must consume the entire catalog name. In free
// text, whitespace still separates a valid command from its arguments.
export function isInvocableSkillName(name: string): boolean {
  return completeToken.test("/" + name);
}

export function* skillReferences(text: string) {
  for (const match of text.matchAll(allReferences)) {
    const start = match.index + match[1]!.length;
    yield { name: match[2]!.slice(1), start, end: start + match[2]!.length };
  }
}
