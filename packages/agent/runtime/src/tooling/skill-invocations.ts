import { skillReferences } from "@lxe/protocol/skill-references";
import type { RuntimeMessage } from "../engine/types";

// Gesture grammar adapted from DeepSeek Harness tool-skill (MIT).
export function invokedSkillNames(text: string): string[] {
  return [...new Set(Array.from(skillReferences(text), ref => ref.name))];
}
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export function renderInvokedSkill(skill: { name: string; root: string; content: string }): string {
  return `<skill_content name="${escape(skill.name)}">\n<skill_resources>\nBase directory: ${skill.root}\nResolve relative resource paths against this directory. Load referenced resources only as needed.\n</skill_resources>\n<skill_instructions>\n${skill.content}\n</skill_instructions>\n</skill_content>`;
}

/** Join runtime-owned Skill entries to their request before measuring or compacting model history. */
export function groupInvokedSkillMessages(messages: readonly RuntimeMessage[]): RuntimeMessage[] {
  const grouped: RuntimeMessage[] = [];
  let index = 0;
  while (index < messages.length) {
    const request = messages[index++]!;
    if (request.role !== "user" || request.environmentContext || request.runtimeContextKind) {
      grouped.push(request);
      continue;
    }
    const skills: string[] = [];
    let next = messages[index];
    while (next?.role === "user" && next.runtimeContextKind === "skill_invocation" && typeof next.content === "string") {
      skills.push(next.content);
      index++;
      next = messages[index];
    }
    if (skills.length === 0) {
      grouped.push(request);
      continue;
    }
    const prefix = skills.join("\n\n");
    grouped.push({ ...request, skillPrefixLength: prefix.length, content: typeof request.content === "string"
      ? `${prefix}\n\n${request.content}`
      : [{ type: "text", text: prefix }, ...request.content] });
  }
  return grouped;
}
