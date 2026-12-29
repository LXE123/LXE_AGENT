import { MoreHorizontal } from "lucide-react";
import { useUiText } from "../../shared/i18n";
import { IconButton } from "../../shared/ui/button";
import { Menu, MenuItem, MenuSeparator, MenuSubmenu, useMenu } from "../../shared/ui/menu";
import { useWorkspaceOpen } from "../workspace-apps/WorkspaceOpenButton";

export function ConversationTitleMenu({ title, directory, forkDisabled, onFork }: {
  title: string; directory: string; forkDisabled: boolean; onFork?: () => void;
}) {
  const t = useUiText();
  const label = t.sessions.actionsFor(title);
  const menu = useMenu({ placement: "bottom-start" });
  const { busy, items, failure } = useWorkspaceOpen(directory, menu);
  return <>
    <IconButton {...menu.triggerProps} size="sm" icon={MoreHorizontal} className="conversation-title-trigger" label={label} />
    {menu.open && <Menu {...menu.menuProps} className="conversation-title-menu" label={label}>
      <MenuSubmenu label={t.workspaceOpen.openWith} title={directory} className="workspace-open-menu" disabled={!directory || busy}>
        {items}
      </MenuSubmenu>
      {failure}
      {onFork && <>
        <MenuSeparator />
        <MenuItem disabled={forkDisabled} onSelect={onFork}>{t.sessions.fork}</MenuItem>
      </>}
    </Menu>}
  </>;
}
