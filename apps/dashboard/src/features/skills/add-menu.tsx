import { Plus } from "lucide-react";
import { useUiText } from "../../shared/i18n";
import { IconButton } from "../../shared/ui/button";
import { Menu, MenuItem, useMenu } from "../../shared/ui/menu";

export function AddSkillMenu({ onAdd, disabled = false }: { onAdd: () => void; disabled?: boolean }) {
  const t = useUiText();
  const { triggerProps, menuProps } = useMenu({ placement: "bottom-end" });
  return <div className="skill-add-menu">
    <IconButton {...triggerProps} variant="secondary" icon={Plus} className="icon-button" disabled={disabled} label={t.userSkills.add} />
    {menuProps.open && <Menu {...menuProps} label={t.userSkills.add}>
      <MenuItem onSelect={onAdd}>{t.userSkills.add}</MenuItem>
    </Menu>}
  </div>;
}
