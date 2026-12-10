/** Exercise the renderer contract with saved workflow outputs and an in-memory session. */
export function fbaLogisticsFixture() {
  const files = new Map<string, string>();
  const phases = new Map<string, string>();
  const turns = new Map<string, string>();
  const permissions = new Map<string, string>();
  const workbookNames = new Map<string, string>();
  let next = 0;
  let nextSession = 0;
  const candidate = "FBA123456789";
  const other = "FBA123456790";
  const unmatched = "FBA123456791";
  const expired = "FBA123456792";
  const withoutEta = "FBA123456793";
  const shipments = [candidate, other, unmatched, expired, withoutEta] as const;
  const reportStore = "Amazon Example US";
  const store = { store_id: "us-shop", store_name: `${reportStore} 深圳示例跨境电子商务有限责任公司`, site_id: "1" };
  const nextSunday = new Date();
  nextSunday.setUTCHours(0, 0, 0, 0);
  nextSunday.setUTCDate(nextSunday.getUTCDate() + 7 - nextSunday.getUTCDay());
  const week = (offset: number) => ({ start: new Date(nextSunday.getTime() + offset * 86_400_000),
    end: new Date(nextSunday.getTime() + (offset + 6) * 86_400_000) });
  const scannedWindow = week(7);
  const verifiedWindow = week(14);
  const providerFailure = { provider: "feiwo", status: "unverified",
    error: { code: "provider_error", message: '{"status": 0, "info": "抱歉！操作失败，请重新操作。"}' } };
  const shanghaiDate = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "Asia/Shanghai" });
  const publish = (path: string, filename: string, data: unknown) => files.set(`${path}/${filename}`, JSON.stringify(data, null, 2));
  const publishForwarders = (output: string, resumed: boolean) => {
    const job = (fba: string, status: string, attempts: unknown[]) => ({
      input: { store_id: store.store_id, fba, expected_warehouse: "PSP3" }, status, attempts,
    });
    const wesaMatch = { provider: "wesa", status: "matched" };
    publish(output, "forwarders.json", { version: 1, jobs: [
      job(candidate, resumed ? "matched_partial" : "pending", resumed ? [providerFailure, wesaMatch] : [providerFailure]),
      job(other, "matched", [providerFailure, wesaMatch]),
      job(unmatched, resumed ? "unresolved" : "pending", resumed ? [
        providerFailure, { provider: "wesa", status: "not_found" }, { provider: "yuntuo", status: "not_found" },
      ] : []),
      job(expired, resumed ? "pending" : "matched", resumed ? [providerFailure, { provider: "wesa", status: "not_found" }, {
        provider: "yuntuo", status: "unverified", error: { code: "page_mismatch", message: "Fixture YunTuo login redirect" },
      }] : [wesaMatch]),
      job(withoutEta, "matched", [wesaMatch]),
    ] });
  };
  return {
    rpc(call: { operation: string; input: Record<string, unknown> }): unknown {
      const { session_id, turn_id } = call.input;
      if (call.operation === "skills.list") {
        return { items: [{ name: "fba-us-logistics-workflow", type: "amazon_fba", description: "FBA logistics fixture" }], total: 1 };
      }
      if (call.operation === "skills.user.list") {
        return { items: [{ id: "logistics", version: "1", name: "fba-us-logistics-workflow", source: "user", enabled: true, available: true }], total: 1 };
      }
      if (call.operation === "sessions.turn.lookup") return { state: phases.get(String(turn_id)) ?? "missing" };
      if (call.operation === "sessions.questions" || call.operation === "sessions.approvals") return { items: [] };
      if (call.operation === "sessions.create") {
        const id = `logistics-session-${++nextSession}`;
        permissions.set(id, "workspace-write");
        return { session_id: id, permission_mode: "workspace-write", blank: true };
      }
      if (call.operation === "sessions.permission.set" && String(session_id).startsWith("logistics-")) {
        const mode = String(call.input.permission_mode);
        permissions.set(String(session_id), mode);
        return { session_id, permission_mode: mode };
      }
      if (call.operation === "sessions.detail" && String(session_id).startsWith("logistics-")) {
        const directory = "/fixture/default";
        return { session: { session_id, title: "FBA logistics", permission_mode: permissions.get(String(session_id)) ?? "workspace-write", workspace_id: directory,
          workspace: { directory, worktree: directory } }, messages: [] };
      }
      if (call.operation === "sessions.stop") {
        const stopped = String(turn_id ?? turns.get(String(session_id)));
        phases.set(stopped, "cancelled");
        return { session_id, stopped_turn_id: stopped, cleared: 1 };
      }
      if (call.operation !== "sessions.send") return undefined;
      const text = String(call.input.text);
      const output = text.match(/FBA物流与改期\/(?:stores|batch)-[a-f0-9-]+/u)?.[0];
      if (!output) return undefined;
      const session = String(session_id ?? (output.includes("/stores-") ? "logistics-directory" : "logistics-batch"));
      const turn = `logistics-turn-${++next}`;
      const firstScan = !files.has(`${output}/scan.json`);
      turns.set(session, turn);
      phases.set(turn, "completed");
      if (output.includes("/stores-")) {
        publish(output, "stores.json", {
          running_stores: [store],
          inactive_stores: [store, { store_id: "uk-shop", store_name: "Amazon Example UK", site_id: "3" }],
        });
      } else if (firstScan) {
        phases.set(turn, "running");
        publish(output, "scan.json", { store_id: store.store_id, complete: true,
          shipments: shipments.map(fba => ({ fba_shipment_id: fba, destination_fc: "PSP3",
            created_date: shanghaiDate.format(Date.now() - (fba === unmatched ? 4 : 3) * 86_400_000), ship_or_delivery_window: {
            window_type: "DELIVERY", window_start_ms: scannedWindow.start.getTime(), window_end_ms: scannedWindow.end.getTime(),
          } })),
          date_change_candidates: shipments, issues: [] });
        publishForwarders(output, false);
      } else if (text.includes("工作台用户已点击「开始修改」")) {
        phases.set(turn, "running");
      } else if (text.includes("export_delivery_review.py")) {
        const name = text.match(/改期核验-[\w.:-]+\.xlsx/u)?.[0];
        if (!name) throw new Error("Export request had no workbook name");
        workbookNames.set(output, name);
      } else {
        publishForwarders(output, true);
        const deadlineBase = Date.now();
        const nextSaturday = week(0).end;
        const reviewWording = {
          [candidate]: { decision: "待核实", reason: "部分尾程运单待补，整票预计送达日待核实。" },
          [other]: { decision: "待补齐改期依据", reason: "尾程仅有标签记录、尚未收件，无预计送达日；需待收件后复核是否需要调整。" },
          [unmatched]: { decision: "无法修改", reason: "尾程仅有标签记录、尚未收件，无预计送达日；当前时段不可编辑，改期核验结束。" },
          [expired]: { decision: "待补齐改期依据", reason: "页面显示的预计送达日期格式待核实，暂不作为改期依据。" },
          [withoutEta]: { decision: "无预计送达日", reason: "尾程在途。" },
        };
        publish(output, "review.json", {
          review_rows: shipments.map(fba => ({ store: reportStore, fba,
            current_start: fba === other ? null : verifiedWindow.start.toISOString().slice(0, 10),
            current_end: fba === other ? null : verifiedWindow.end.toISOString().slice(0, 10),
            candidate_start: fba === other ? nextSunday.toISOString().slice(0, 10) : "2026-11-29",
            candidate_end: fba === other ? nextSaturday.toISOString().slice(0, 10) : "2026-12-05",
            candidate_status: fba === other ? "不可选" : "未核实",
            edit_status: fba === unmatched ? "不可编辑" : "可编辑",
            deadline: new Date(deadlineBase + (fba === expired ? -1 : fba === other ? 2 : 1) * 86_400_000).toISOString(), received_quantity: 0,
            ...reviewWording[fba] })),
          logistics_rows: [{ store: reportStore, fba: candidate, forwarder: "飞沃", forwarder_number: "WEB26111263",
            tracking_number: "FIXTURE-TRACK-1", carrier: "UPS", status_text: "On the Way", eta: "2026-11-30" }],
        });
      }
      return { session_id: session, turn_id: turn, message_id: turn, created: !session_id, state: phases.get(turn) };
    },
    file(call: { operation: string; input: any }): unknown {
      const path = call.input.ref?.path ?? call.input.path;
      if (typeof path !== "string" || !path.startsWith("FBA物流与改期/")) return undefined;
      if (call.operation === "list") {
        const name = workbookNames.get(path);
        return { ok: true, value: { entries: name ? [{ name, path: `${path}/${name}`, kind: "file" }] : [], next: null } };
      }
      if (call.operation === "prepare") return files.has(path)
        ? { ok: true, value: { handle: path, metadata: { version: "1" }, missingFonts: [] } }
        : { ok: false, error: { kind: "not_found", operation: "prepare", diagnostic: "Fixture file is not ready" } };
      if (call.operation === "applications") return { ok: true, value: [] };
      if (call.operation === "stat" && path.endsWith(".xlsx")) return {
        ok: true, value: { key: path, name: path.split("/").at(-1), path, extension: ".xlsx", kind: "excel", version: "1", size: 100, source: "current_file" },
      };
      return undefined;
    },
    readText(handle: string) {
      const text = files.get(handle);
      return text === undefined ? undefined : { ok: true, value: { text, page: 1, offset: 1, lines: 1, next: 2, eof: true, version: "1" } };
    },
  };
}
