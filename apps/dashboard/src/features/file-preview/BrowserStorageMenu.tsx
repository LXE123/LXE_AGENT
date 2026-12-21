import { useEffect, useState } from "react";
import { Ellipsis, Eraser } from "lucide-react";
import type { BrowserStorageAction, BrowserStorageMode, ManualToolsBridge } from "@lxe/desktop-protocol";
import { useUiText } from "../../shared/i18n";
import { IconButton } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/dialog";
import { Menu, MenuItem, MenuItemRadio, MenuLabel, MenuSeparator, useMenu } from "../../shared/ui/menu";
import { Notice } from "../../shared/ui/notice";

export function BrowserStorageMenu({ sessionId, id, api }: { sessionId: string; id: string; api: ManualToolsBridge }) {
  const t = useUiText().browserStorage;
  const { triggerProps, menuProps, open } = useMenu({ placement: "bottom-end" });
  const [mode, setMode] = useState<BrowserStorageMode>();
  const [action, setAction] = useState<BrowserStorageAction>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) {
      if (!action) {
        setMode(undefined);
        setError("");
      }
      return;
    }
    let active = true;
    setError("");
    void api.call({ operation: "browser.storage", input: { sessionId, id } }).then(
      value => { if (active) setMode(value); },
      reason => { if (active) setError(String(reason)); },
    );
    return () => { active = false; };
  }, [open, action, sessionId, id, api]);

  const scope = mode === "session" ? t.clearSession : t.clearWorkspace;
  const change = action !== "clear" && action !== "clearAll";
  async function confirm() {
    if (!mode || !action || pending) return;
    setPending(true);
    try {
      setMode(await api.call({ operation: "browser.changeStorage", input: { sessionId, id, current: mode, action } }));
      setAction(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setPending(false); }
  }

  return <>
    <IconButton {...triggerProps} icon={Ellipsis} label={t.menu} />
    {open && (mode || error) && <Menu {...menuProps} label={t.menu} className="browser-storage-menu" wrapLabels>
      <MenuLabel>{t.heading}</MenuLabel>
      {error ? <Notice tone="danger">{error}</Notice> : <>
        {(["shared", "session", "temporary"] as const).map(value => <MenuItemRadio key={value} disabled={!mode} checked={mode === value}
          description={t[`${value}Hint`]} onSelect={() => { if (mode !== value) setAction(value); }}>
          {t[value]}
        </MenuItemRadio>)}
        <MenuSeparator />
        {mode !== "shared" && <MenuItem icon={Eraser} disabled={!mode} onSelect={() => setAction("clear")}>{scope}</MenuItem>}
        <MenuItem tone="danger" disabled={!mode} onSelect={() => setAction("clearAll")}>{t.clearAll}</MenuItem>
      </>}
    </Menu>}
    {action && <ConfirmDialog title={action === "clear" ? scope : action === "clearAll" ? t.clearAll : t.switchTitle(t[action])}
      description={change ? t.switchNote : action === "clearAll" ? t.clearAllNote : mode === "session" ? t.clearSessionNote : t.clearWorkspaceNote}
      confirmLabel={change ? t.change : t.clear} cancelLabel={t.cancel} tone="danger" pending={pending} error={error}
      confirmDisabled={!!error}
      onConfirm={() => void confirm()} onCancel={() => { setAction(undefined); setError(""); }}>
      <p>{t.warning}</p>
    </ConfirmDialog>}
  </>;
}
