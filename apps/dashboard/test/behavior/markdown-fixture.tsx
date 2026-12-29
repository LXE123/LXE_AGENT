import { answer } from "../features/sessions/conversation-fixture";
import { UnifiedConversationRow } from "../../src/features/sessions/view";
import { SkillDetailDialog } from "../../src/shared/ui/skill-detail-dialog";
import "../../src/features/capabilities/theme.css";

export type MarkdownSurface = "conversation" | "streaming" | "streaming-process" | "skill";
const noop = () => {};
const unusedFileAction = async () => { throw new Error("Markdown fixture has no files to open"); };

// Exercise both production Markdown consumers, including their real wrappers.
// Use an attached document: SKILL.md intentionally omits its opening H1 and
// already has dedicated coverage in shared/skill-preview.test.tsx.
export function MarkdownFixture({ surface, content, status }: { surface: MarkdownSurface; content: string; status?: string }) {
  if (surface === "skill") return <SkillDetailDialog themeClassName="capabilities-theme"
    title="Markdown preview" skill={{ name: "markdown-fixture", type: "default", description: "Skill description for the file preview.",
      location: "/skills/markdown-fixture/SKILL.md", references: [] }}
    close={noop} onUse={noop} files={["SKILL.md", "reference.md"]} selectedFile="reference.md" onSelectFile={noop} content={content}
  />;
  return <main className="conversation-feed" aria-label="Conversation preview">
    <UnifiedConversationRow row={{ id: "markdown-message", groupId: "markdown-group", turnId: "markdown-turn",
      kind: "message", presentation: surface === "streaming-process" ? "process" : "final", createdAt: 1,
      status: status ?? (surface.startsWith("streaming") ? "streaming" : "completed"),
      item: answer("markdown-message", content, { display_group_id: "markdown-group", turn_id: "markdown-turn",
        status: status === "error" ? "error" : (status ?? (surface.startsWith("streaming") ? "streaming" : "completed")) === "streaming" ? "streaming" : "completed",
        presentation: surface === "streaming-process" ? "process" : "final" }) }}
      expanded={false} onToggle={noop} onOpenFile={unusedFileAction}
      onRevealFile={unusedFileAction} onOpenAttachment={unusedFileAction} />
  </main>;
}
