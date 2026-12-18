import type { BrowserSize, BrowserSnapshot } from "@lxe/desktop-protocol";
import { Maximize, Monitor, MonitorSmartphone, Smartphone, Tablet } from "lucide-react";
import { useUiText } from "../../shared/i18n";
import { IconButton } from "../../shared/ui/button";
import { Menu, MenuItemRadio, MenuLabel, useMenu } from "../../shared/ui/menu";

const dimensions = (size: BrowserSize) => `${size.width} × ${size.height}`;

export function ViewportMenu({ state, onSelect }: { state: BrowserSnapshot | null; onSelect(size: BrowserSize | null): void }) {
  const t = useUiText().manualTools;
  const { triggerProps, menuProps } = useMenu({ placement: "bottom-end" });
  const active = state?.viewport;
  const presets = [
    { icon: Smartphone, label: t.mobile, width: 375, height: 812 },
    { icon: Tablet, label: t.tablet, width: 768, height: 1024 },
    { icon: Monitor, width: 1024, height: 768 },
    { icon: Monitor, width: 1280, height: 800 },
  ];
  const selected = presets.find(p => p.width === active?.width && p.height === active.height);
  const label = active ? t.viewport + " · " + dimensions(active) : t.viewport;
  return <>
    <IconButton {...triggerProps} icon={active ? selected?.icon ?? Monitor : MonitorSmartphone}
      label={label} disabled={!state?.url} />
    {menuProps.open && <Menu {...menuProps} label={t.viewport}>
      {active?.source === "agent" && <MenuLabel>{t.temporarySize} · {dimensions(active)}</MenuLabel>}
      <MenuItemRadio icon={Maximize} checked={!active} onSelect={() => onSelect(null)}>{t.responsive}</MenuItemRadio>
      {presets.map(p => <MenuItemRadio key={p.width} icon={p.icon} checked={selected === p}
        detail={p.label && dimensions(p)} onSelect={() => onSelect({ width: p.width, height: p.height })}>
        {p.label ?? dimensions(p)}
      </MenuItemRadio>)}
    </Menu>}
  </>;
}
