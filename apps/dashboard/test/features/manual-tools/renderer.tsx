import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { watchBrowserTabs } from "../../../src/features/file-preview/browser-guests";
import { FilePreviewLayout, PreviewHeaderActions } from "../../../src/features/file-preview/Sidebar";
import { setFileBridgeForTests } from "../../../src/features/file-preview/api";
import { Menu, MenuItem, useMenu } from "../../../src/shared/ui/menu";
import { Dialog } from "../../../src/shared/ui/dialog";
import "../../../src/styles.css";
watchBrowserTabs(window.lxe.tools, "Browser");
setFileBridgeForTests({ call: async call => call.operation === "list" ? { rootPath: "/fixture", version: "1", entries: [{ name: "notes.txt", path: "notes.txt", kind: "file" }], next: null } : call.operation === "watch-directory" || call.operation === "directory-version" ? { version: "1" } : undefined } as never);
function Fixture() {
  const [session, setSession] = useState("a"), [modal, setModal] = useState(false);
  const menu = useMenu({ placement: "bottom-end" });
  (window as any).toolsFixture = { setSession, setModal, setMenu: menu.setOpen };
  return <><nav><button onClick={() => setSession(session === "a" ? "b" : "a")}>Switch session</button><span>{session}</span><button {...menu.triggerProps} style={{ float: "right" }}>Menu</button>
    <Menu {...menu.menuProps} label="Test">{[1, 2, 3, 4, 5].map(i => <MenuItem key={i} onSelect={() => {}}>Item {i}</MenuItem>)}</Menu></nav><FilePreviewLayout sessionId={session}><div style={{ padding: 20, flex: 1 }}><PreviewHeaderActions /><h2>工具测试</h2></div></FilePreviewLayout>{modal ? <Dialog title="Modal" onClose={() => setModal(false)} /> : null}</>;
}
document.body.style.cssText="margin:0;color:var(--text)";
const style = document.createElement("style"); style.textContent="#root{height:100vh;display:flex;flex-direction:column}nav{height:32px;flex:none}.file-layout{flex:1;min-height:0}*{box-sizing:border-box}button{cursor:pointer}"; document.head.append(style);
createRoot(document.getElementById("root")!).render(<Fixture />);
