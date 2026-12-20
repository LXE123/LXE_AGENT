import { MoreHorizontal, Split } from "lucide-react";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { IconButton } from "../../shared/ui/button";
import { Menu, MenuItem, useMenu } from "../../shared/ui/menu";

export function ForkMenu({ disabled, onFork, placement = "header" }: {
  disabled: boolean; onFork: () => void; placement?: "header" | "reply";
}) {
  const t = useUiText();
  const { triggerProps, menuProps } = useMenu({ placement: placement === "header" ? "bottom-end" : "top-start" });
  return <>
    <IconButton {...triggerProps} size="sm" icon={MoreHorizontal} className="message-meta-action"
      disabled={disabled} label={t.sessions.forkMenu} />
    {menuProps.open && <Menu {...menuProps} className="conversation-fork-menu" label={t.sessions.forkMenu}>
      <MenuItem icon={<Split aria-hidden="true" size={ICON.sm} style={{ transform: "rotate(90deg)" }} />}
        disabled={disabled} onSelect={onFork}>{t.sessions.fork}</MenuItem>
    </Menu>}
  </>;
}
