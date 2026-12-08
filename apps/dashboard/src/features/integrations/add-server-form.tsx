import { Panel } from "../../shared/ui/surface";
import { SegmentedControl } from "../../shared/ui/choice";
import { Field, Input } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { Button, IconButton } from "../../shared/ui/button";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { McpServerAddInput } from "@lxe/desktop-protocol";
import { addMcpServer } from "../../api/mcp-actions";
import { queryError } from "../../api/queries";
import { dashboardQueryKeys } from "../../api/query-keys";
import { useUiText } from "../../shared/i18n";

function EntryList({ name, label, first, second }: { name: string; label: string; first: string; second?: string }) {
  const { mcp } = useUiText();
  const nextId = useRef(0);
  const [rows, setRows] = useState<number[]>([]);
  return <fieldset className="mcp-entry-list">
    <legend>{label}</legend>
    {rows.map((id, index) => <div className="mcp-entry-row" key={id}>
      <Input name={name} aria-label={`${label} · ${first} ${index + 1}`} placeholder={first} required={name !== "args"} />
      {second && <Input name={name + "-value"} aria-label={`${label} · ${second} ${index + 1}`} placeholder={second} required={name === "env_headers"} />}
      <IconButton icon={Trash2} className="mcp-icon" onClick={() => setRows(rows.filter(row => row !== id))}
        label={`${mcp.remove} · ${label} ${index + 1}`} />
    </div>)}
    <Button variant="ghost" icon={Plus} className="mcp-quiet" onClick={() => setRows([...rows, nextId.current++])}
      aria-label={`${mcp.addRow} · ${label}`}>{mcp.addRow}</Button>
  </fieldset>;
}

export function McpAddForm({ onClose }: { onClose: () => void }) {
  const { mcp, tools } = useUiText();
  const cache = useQueryClient();
  const [transport, setTransport] = useState<McpServerAddInput["transport"]>("streamable-http");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const values = (name: string) => data.getAll(name).map(String);
    function pairs(name: string) {
      const entries = values(name);
      const vals = values(name + "-value");
      const keys = entries.map(key => key.trim());
      if (new Set(keys).size !== keys.length) throw new Error(mcp.duplicate);
      return new Map(keys.map((key, i) => [key, vals[i]!]));
    }
    setSaving(true);
    setError("");
    try {
      const name = field("name");
      let input: McpServerAddInput;
      if (transport === "stdio") {
        const env = pairs("env");
        for (const item of values("passEnv")) {
          const key = item.trim();
          if (env.has(key)) throw new Error(mcp.duplicate);
          env.set(key, "${" + key + "}");
        }
        input = { name, transport, command: field("command"), args: values("args"), env: Object.fromEntries(env), ...(field("cwd") && { cwd: field("cwd") }) };
      } else {
        input = { name, transport, url: field("url"), ...(field("token") && { bearer_token_env_var: field("token") }),
          headers: Object.fromEntries(pairs("headers")), env_headers: Object.fromEntries(pairs("env_headers")) };
      }
      await addMcpServer(input);
      await cache.invalidateQueries({ queryKey: dashboardQueryKeys.mcpServers.all });
      onClose();
    } catch (cause) {
      setError(queryError(cause));
    } finally {
      setSaving(false);
    }
  }
  return <form className="mcp-form" onSubmit={save} autoComplete="off">
    <Button variant="ghost" icon={ArrowLeft} className="mcp-quiet" onClick={onClose} disabled={saving}>{mcp.back}</Button>
    <h3>{mcp.newTitle}</h3>
    <fieldset className="mcp-form-fields" disabled={saving}>
      <Panel>
        <div className="mcp-form-group">
          <Field label={mcp.name} hint={mcp.nameHint}><Input autoFocus name="name" required pattern={"[A-Za-z0-9_\\-]+"} placeholder="my-service" /></Field>
          <fieldset className="mcp-transport"><legend>{mcp.transport}</legend>
            <SegmentedControl label={mcp.transport} name="transport" value={transport}
              options={[{ value: "stdio", label: mcp.stdio + " (stdio)" }, { value: "streamable-http", label: "Streamable HTTP" }]}
              onChange={kind => { setTransport(kind); setError(""); }} />
          </fieldset>
        </div>
      </Panel>
      <Panel hidden={transport !== "streamable-http"}>
        <fieldset className="mcp-form-group" disabled={transport !== "streamable-http"}>
          <Field label="URL"><Input type="url" name="url" required placeholder="https://example.com/mcp" /></Field>
          <details><summary>{mcp.advanced}</summary>
            <Field label={mcp.bearer}><Input name="token" placeholder="MCP_ACCESS_TOKEN" /></Field>
            <EntryList name="headers" label={mcp.headers} first={mcp.key} second={mcp.value} />
            <EntryList name="env_headers" label={mcp.envHeaders} first={mcp.key} second={mcp.variable} />
          </details>
        </fieldset>
      </Panel>
      <Panel hidden={transport !== "stdio"}>
        <fieldset className="mcp-form-group" disabled={transport !== "stdio"}>
          <Field label={mcp.command}><Input name="command" required placeholder="node" /></Field>
          <EntryList name="args" label={mcp.args} first={mcp.arg} />
          <details><summary>{mcp.advanced}</summary>
            <Field label={mcp.cwd}><Input name="cwd" placeholder="/path/to/project" /></Field>
            <EntryList name="env" label={mcp.env} first={mcp.key} second={mcp.value} />
            <EntryList name="passEnv" label={mcp.passEnv} first={mcp.variable} />
          </details>
        </fieldset>
      </Panel>
    </fieldset>
    {error && <Notice tone="danger" className="connection-row-error">{error}</Notice>}
    <div className="mcp-form-actions">
      <Button className="mcp-secondary" disabled={saving} onClick={onClose}>{mcp.cancel}</Button>
      <Button variant="primary" type="submit" className="mcp-primary" disabled={saving}>{saving ? tools.saving : mcp.save}</Button>
    </div>
  </form>;
}
