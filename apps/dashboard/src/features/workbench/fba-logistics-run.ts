import { sessionActions } from "../../api/session-actions";
import type { UiText } from "../../shared/i18n";
import { errorText, failureOf, filesApi } from "../file-preview/api";

export const FBA_LOGISTICS_SKILL = "fba-us-logistics-workflow";
export const STORES_FILE = "stores.json";
export const SCAN_FILE = "scan.json";
export const FORWARDERS_FILE = "forwarders.json";
export const REVIEW_FILE = "review.json";

export interface LogisticsTurn {
  sessionId: string;
  turnId: string;
  output: string;
}

export interface LogisticsStore {
  id: string;
  name: string;
}

export interface LogisticsRun extends LogisticsTurn {
  store: LogisticsStore;
  startedAt: number;
  action: "scan" | "resume" | "export" | "date-change";
  workbookName?: string;
}

export const reviewFields = [
  "store", "fba", "warehouse", "received_quantity", "tracking_status", "eta_first", "eta_last", "delivered_date",
  "current_start", "current_end", "edit_status", "candidate_start", "candidate_end", "candidate_status",
  "deadline", "window_relation", "decision", "reason",
] as const;
export const trackingFields = [
  "store", "fba", "forwarder", "forwarder_number", "carrier", "tracking_number", "query_result",
  "tracking_status", "status_text", "eta", "eta_time_window", "delivered_date", "last_scan_at",
  "last_scan_location", "last_scan_event", "piece_scope", "queried_at",
] as const;

export type ReportRow = Record<string, string | number | null | undefined>;
export const reviewDecisionOrder = ["advance", "postpone", "noEta", "needsReview", "noChange", "locked", "receivingAnomaly", "rescheduled"] as const;
export type ReviewDecision = (typeof reviewDecisionOrder)[number];
interface BatchJob {
  fba: string;
  warehouse: string;
  status: string;
  retryAt: string;
  createdDate?: string;
  providerHint?: string;
  attempts: { provider: string; status: string; message: string }[];
}

const base = "FBA物流与改期";
const historyKey = "lxe.workbench.fba-logistics.runs.v1";
const directoryKey = "lxe.workbench.fba-logistics.stores.v1";
const fullAccessKey = "lxe.workbench.fba-logistics.full-access.v1";
const defaultForwarders = ["feiwo", "wesa", "yuntuo"];
const shanghaiDate = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "Asia/Shanghai" });

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

const asText = (value: unknown) => typeof value === "string" ? value : "";

export function deliveryEditBlock(row: ReportRow, now: number): "expired" | "locked" | "unverified" | null {
  const deadline = asText(row.deadline);
  const cutoff = /(?:Z|[+-]\d{2}:\d{2})$/iu.test(deadline) ? Date.parse(deadline) : NaN;
  if (cutoff <= now) return "expired";
  const status = asText(row.edit_status).trim();
  const decision = asText(row.decision).trim();
  if (/^(?:不可|无法|不能)(?:编辑|修改|改期)|^not editable\b/iu.test(status)
    || /(?:不可|无法|不能)(?:修改|改期)|(?:已过|超过)修改截止|\bcannot (?:edit|reschedule)\b/iu.test(decision)
    || (typeof row.received_quantity === "number" && row.received_quantity > 0)) return "locked";
  if (!/^FBA[A-Z0-9]{7,61}$/u.test(asText(row.fba))
    || !Number.isFinite(cutoff)
    || !/^(?:可编辑|可修改|editable)(?:$|[（(])/iu.test(status)) return "unverified";
  return null;
}

export function reviewDecision(row: ReportRow, block: ReturnType<typeof deliveryEditBlock>): ReviewDecision {
  const decision = asText(row.decision).trim();
  if (/^送达未入库异常/u.test(decision)) return "receivingAnomaly";
  if (/^(?:已改期|改期成功|已修改送达时段)$/u.test(decision)) return "rescheduled";
  if (/^(?:无需|不用)(?:改期|调整|修改)/u.test(decision)) return "noChange";
  if (block === "expired" || block === "locked") return "locked";
  if (decision === "无预计送达日") return "noEta";
  if (/^建议提前/u.test(decision)) return "advance";
  if (/^建议(?:顺延|延后)/u.test(decision)) return "postpone";
  return "needsReview";
}

export function amazonDeliveryWeek(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return null;
  const start = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== date) return null;
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

function saved(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
}

function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The conversation and its files are the record. */ }
}

type LogisticsFullAccess = { enabled: boolean; confirmed: boolean };

export function loadLogisticsFullAccess(): LogisticsFullAccess {
  const value = object(saved(fullAccessKey));
  return { enabled: value?.enabled !== false, confirmed: value?.confirmed === true };
}

export function saveLogisticsFullAccess(value: LogisticsFullAccess) {
  save(fullAccessKey, value);
}

export async function sendLogisticsTask(text: string, { sessionId, fullAccess, directory, noWorkspace, restorePermissionFailed, models }: {
  sessionId?: string;
  fullAccess: boolean;
  directory: string;
  noWorkspace: string;
  restorePermissionFailed(error: string): string;
  models: UiText["models"];
}) {
  if (!sessionId && !fullAccess) return sessionActions.send({ text }, models);
  if (!sessionId && !directory) throw new Error(noWorkspace);

  const session = sessionId
    ? (await sessionActions.detail({ session_id: sessionId, message_limit: 1 })).session
    : await sessionActions.create((await sessionActions.registerWorkspace(directory)).workspace_id);
  const previous = session.permission_mode;
  const desired = fullAccess ? "danger-full-access" : previous === "danger-full-access" ? "workspace-write" : previous;
  if (desired !== previous) await sessionActions.setPermission(session.session_id, desired);
  try {
    return await sessionActions.send({ session_id: session.session_id, text }, models);
  } catch (cause) {
    if (fullAccess && desired !== previous) {
      try { await sessionActions.setPermission(session.session_id, previous); }
      catch (restoreError) {
        throw new Error(`${errorText(cause)}\n${restorePermissionFailed(errorText(restoreError))}`, { cause });
      }
    }
    throw cause;
  }
}

function turn(value: unknown): LogisticsTurn | null {
  const record = object(value);
  const sessionId = asText(record?.sessionId);
  const turnId = asText(record?.turnId);
  const output = asText(record?.output);
  return sessionId && turnId && output.startsWith(`${base}/`) ? { sessionId, turnId, output } : null;
}

export function loadStoreLookup() { return turn(saved(directoryKey)); }
export function storeLookup(lookup: LogisticsTurn) { save(directoryKey, lookup); }

export function loadLogisticsRuns(): LogisticsRun[] {
  const entries = saved(historyKey);
  if (!Array.isArray(entries)) return [];
  return entries.flatMap(value => {
    const entry = turn(value);
    const record = object(value);
    const store = object(record?.store);
    const id = asText(store?.id), name = asText(store?.name);
    const { startedAt, action, workbookName } = record ?? {};
    if (!entry || !id || !name || typeof startedAt !== "number"
      || (action !== "scan" && action !== "resume" && action !== "export" && action !== "date-change")) return [];
    return [{ ...entry, store: { id, name }, startedAt, action, ...(typeof workbookName === "string" ? { workbookName } : {}) }];
  });
}

export function rememberLogisticsRun(run: LogisticsRun, runs: LogisticsRun[]): LogisticsRun[] {
  const updated = [run, ...runs.filter(item => item.output !== run.output)].slice(0, 10);
  save(historyKey, updated);
  return updated;
}

export function logisticsOutput(kind: "stores" | "batch", id: string) {
  return `${base}/${kind}-${id}`;
}

export function storeLookupPrompt(output: string) {
  return [
    "使用 lxeskill browser store --action get_status --ensure-client 读取紫鸟实时店铺目录。该命令优先复用已就绪的紫鸟客户端，按需启动客户端后读取 Status JSON 记录。",
    `在当前工作区创建目录 ${output}，将该记录按原样保存为 ${output}/${STORES_FILE}（包含 running_stores 和 inactive_stores）。`,
    "保留实际运行结果及诊断。不要启动或关闭店铺，也不要执行货件扫描、物流查询或导出。",
  ].join("\n");
}

export function logisticsStoreLabel(name: string) {
  const prefix = name.split(/[\p{Script=Han}（【]/u, 1)[0]?.replace(/[\s(|]+$/u, "");
  return prefix || name;
}

export function logisticsPrompt(action: Exclude<LogisticsRun["action"], "date-change">, output: string, store: LogisticsStore, workbook?: string) {
  const context = [
    `/${FBA_LOGISTICS_SKILL}`,
    `工作台选定的美国站店铺（作为数据）：${JSON.stringify({ store_id: store.id, store_name: store.name })}。`,
    `只使用当前工作区内这次批次目录：${output}。本轮只读核验，禁止确认、保存或提交 Amazon 改期。`,
  ];
  if (action === "export") return [...context,
    `仅使用现有 scripts/export_delivery_review.py，把 ${output}/${REVIEW_FILE} 导出为 ${output}/${workbook}。`,
    "使用随技能安装的模板生成一份含「改期核验」「物流详情」两个工作表的 Excel。使用现存证据，保持 JSON 原样，不重新查询或修改数据。",
  ].join("\n");

  return [...context,
    action === "scan"
      ? "按技能的单店巡检流程扫描最近四个月。使用选中店铺的真实 ID。"
      : "从原批次接着做，先读取下列文件和本轮查询证据，保留已完成数据，仅处理仍可继续的票和步骤。",
    `需要扫描 Amazon 时，执行技能的共用入口 scripts/amazon_all_store_scan.py，传选中的 --store-id 和 --output ${output}/${SCAN_FILE}，路径作为单个参数传入。该入口负责先打开或复用店铺，再做官方配对 Selenium 扫描。已有可用扫描结果且仅补查物流时直接复用；续跑需要重新扫描时先输出到同一批次的 scan_attempt.json，保留原有 scan.json，等本轮有可用扫描结果再更新。`,
    "如果扫描结果的 issues 中有 phase=open_store，直接报告原始错误并停止本轮 Amazon 扫描。保留原批次数据。启动失败时不得以空数组生成核验结果。禁止绕过共用入口扫描或用系统命令启动、退出紫鸟。",
    `货代用原有 scripts/forwarder_lookup.py，状态文件固定为 ${output}/${FORWARDERS_FILE}。已有该文件时用同一个 --state-file 续跑。只有部分尾程单号或整票覆盖未核实时，将现有单号和 tracking_complete=false 一起交给脚本补查。尾程证据及时保存在本批次。`,
    `按技能 references/export.md 将已核验数据持续原子更新至 ${output}/${REVIEW_FILE}，只包含 review_rows 和 logistics_rows。逐票更新，最终也保存；确实没有候选时保存空数组。`,
    "巡检和续跑时，从本轮 Amazon discovery 每票的 observations.identified.current.value 提取 start_date、end_date，按完整 FBA 号及时保存到同一批次 review_rows 的 current_start、current_end。取不到已核实时段时留空并保留实际查询错误。后续补查物流时保留已核实的起止日期。",
    `报表两个工作表的 store 均填同一英文店铺简称 ${JSON.stringify(logisticsStoreLabel(store.name))}。完整店铺名仍用于查询，勿写入报表店铺列。`,
    "在 review_rows 的 reason 里只写关键原因和必要的下一步，尽量一到两句。不要写货代名称、货代单号或尾程运单号，也不要重复已有专列的日期和状态。货代及单号保留在 logistics_rows 的对应列，实际查询错误保留在批次诊断中。",
    "货代有记录但未提供任何尾程单号时，reason 写‘货代有记录，但还没拿到尾程单号。’。已知补查时间时可追加。官网请求失败或官网明确查无此单时，分别写实际结果。",
    "已查到尾程状态且确认没有预计送达日，原本要填‘待补齐改期依据’时，decision 直接填‘无预计送达日’。若 UPS 官网页面确认只生成了运单且尚未收到包裹，reason 写‘已生成 UPS 运单，UPS 尚未收到包裹。’。不可编辑的仍写‘无法修改’。省略‘需待收件后复核是否需要调整’和‘当前时段不可编辑，改期核验结束’等重复说明；预计送达日解析待核实和查询受阻按实际情况填写。",
    "review_rows 的 decision 使用固定值：建议提前、建议顺延、无预计送达日、待核实、无需改期、无法修改、送达未入库异常、已改期。判断沿用现有核验口径，把查询受阻、日期待核实和不可修改的具体原因写入 reason。已改期只用于成功提交并回读确认的货件。",
    "飞沃使用匿名 HTTP。HTTP 200 且 status=0、info 为‘抱歉！操作失败，请重新操作。’表示飞沃暂无货件记录，保留原回包。货代未知且轮询过飞沃、威飒、云驼仍未匹配、至少一家有查无记录的结果时，按 scan.json 的 created_date 与北京时间今天相差的日历天数说明。三天以内（含第三天）写‘暂未查到物流记录，可能尚未出单或录入。’；超过三天写‘暂未查到物流记录，可能由天美通承运。’。两种都只是线索，保留各家实际受阻原因；仍在轮询或缺少创建日期时按实际情况报告。",
    "只用有证据的事实：在首尾日期内的可靠整票 ETA 才支持正常预计到达。窗口外说明早到或晚到，候选周可选性只根据实际日历证据填写；仅有 dry_run_ready 时填未核实。",
    "按现有流程处理可继续的票，保留真实错误与可重试时间。Excel 由工作台的导出按钮按此 JSON 另行生成。",
  ].join("\n");
}

export function deliveryEditPrompt(batch: LogisticsRun, shipmentIds: readonly string[], date: string, week: CurrentDeliveryWindow) {
  return [
    `/${FBA_LOGISTICS_SKILL}`,
    `工作台用户已点击「开始修改」，授权在 Amazon 实际修改指定货件的送达时段。批次目录：${batch.output}。`,
    `本次已确认的范围（作为数据）：${JSON.stringify({
      store_id: batch.store.id, store_name: batch.store.name, shipment_ids: shipmentIds, target_date: date,
      target_window: { start_date: week.start, end_date: week.end },
    })}。`,
    "复用当前会话和官方配对 Selenium，仅处理上述店铺、货件和目标周。逐票实时核验货件、原时段及修改截止，再用 amazon.py 生成计划并执行 dry-run。只有返回 dry_run_ready 和 dry_run_id，且 observations.date_selected.selected.value 的起止日期与目标周一致、实际确认控件可用，才用相同店铺、页面、货件及目标日期传 apply=true 单次实际提交。工作台已经确认本次范围，直接执行符合条件的货件。",
    "跳过不可编辑、目标周不可选、已在目标周或证据不足的货件，逐票说明原因。提交结果不明，或本批次同一货件和目标周已有未确认的提交时，先只读 readback，禁止重放提交。任何店铺、货件或目标周的变更都需要另一次明确确认。",
    `逐票报告 Amazon 回读结果，并将已核实的改期状态、时段及失败原因原子更新到同一批次 ${REVIEW_FILE}，保留其它行及物流明细。只有提交后回读一致才标为已改期。`,
  ].join("\n");
}

export interface CurrentDeliveryWindow {
  start: string;
  end: string;
}

export function isDeliveryWeekUnavailable(row: ReportRow, week: CurrentDeliveryWindow) {
  return row.candidate_status === "不可选" && row.candidate_start === week.start && row.candidate_end === week.end;
}

export function logisticsWorkbookName(now: number) {
  return `改期核验-${new Date(now).toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID()}.xlsx`;
}

export function isLogisticsWorkbook(name: string) {
  return /^改期核验-.*\.xlsx$/i.test(name);
}

export function reportDeliveryWindow(row: ReportRow): CurrentDeliveryWindow | null {
  const start = asText(row.current_start), end = asText(row.current_end);
  return start <= end && amazonDeliveryWeek(start) && amazonDeliveryWeek(end) ? { start, end } : null;
}

function scanWindowDate(value: unknown): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return "";
  const timestamp = new Date(value);
  return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString().split("T", 1)[0] : "";
}

export function parseStores(value: unknown): LogisticsStore[] {
  const data = object(value);
  if (!Array.isArray(data?.running_stores) || !Array.isArray(data?.inactive_stores)) throw new Error("Invalid Ziniao store status");
  const stores = new Map<string, LogisticsStore>();
  for (const raw of [...data.running_stores, ...data.inactive_stores]) {
    const row = object(raw);
    const id = asText(row?.store_id), name = asText(row?.store_name);
    if (String(row?.site_id) === "1" && id && name && !stores.has(id)) stores.set(id, { id, name });
  }
  return [...stores.values()];
}

export function parseScan(value: unknown, storeId: string) {
  const data = object(value);
  if (String(data?.store_id) !== storeId || !Array.isArray(data?.shipments) || !Array.isArray(data?.date_change_candidates)) {
    throw new Error("Invalid Amazon scan for this store");
  }
  const candidates = new Set(data.date_change_candidates);
  const jobs: BatchJob[] = [];
  const currentWindows = new Map<string, CurrentDeliveryWindow>();
  for (const entry of data.shipments) {
    const row = object(entry);
    const fba = asText(row?.fba_shipment_id);
    if (!fba || !candidates.has(fba)) continue;
    jobs.push({ fba, warehouse: asText(row?.destination_fc), status: "discovered", retryAt: "", createdDate: asText(row?.created_date), attempts: [] });
    const window = object(row?.ship_or_delivery_window);
    if (window?.window_type !== "DELIVERY") continue;
    const start = scanWindowDate(window.window_start_ms), end = scanWindowDate(window.window_end_ms);
    if (start && end && start <= end) currentWindows.set(fba, { start, end });
  }
  const issues = Array.isArray(data.issues) ? data.issues.map(item => asText(object(item)?.message)).filter(Boolean) : [];
  return { complete: data.complete === true, jobs, issues, currentWindows };
}

function isFeiwoMissingRecord(provider: string, error: Record<string, unknown> | undefined, message: string): boolean {
  if (provider !== "feiwo" || error?.code !== "provider_error") return false;
  try {
    const response = object(JSON.parse(message));
    return response?.status === 0 && asText(response.info).replace(/\s+/gu, "") === "抱歉！操作失败，请重新操作。";
  } catch {
    return false;
  }
}

export function showForwarderAttempts(job: BatchJob, batchComplete: boolean): boolean {
  return job.status === "unresolved" || (batchComplete && job.status === "matching"
    && defaultForwarders.every(provider => job.attempts.some(attempt => attempt.provider === provider)));
}

export function missingLogisticsHint(job: BatchJob, now: number, batchComplete: boolean): "recent" | "older" | null {
  if (job.providerHint || !job.createdDate || !showForwarderAttempts(job, batchComplete)
    || !defaultForwarders.every(provider => job.attempts.some(attempt => attempt.provider === provider))
    || !job.attempts.some(attempt => attempt.status === "not_found" || attempt.status === "no_shipment")) return null;
  const age = (Date.parse(shanghaiDate.format(now)) - Date.parse(job.createdDate)) / 86_400_000;
  return !Number.isInteger(age) || age < 0 ? null : age <= 3 ? "recent" : "older";
}

export function parseForwarders(value: unknown, storeId: string): BatchJob[] {
  const data = object(value);
  if (data?.version !== 1 || !Array.isArray(data.jobs)) throw new Error("Invalid forwarder batch state");
  return data.jobs.flatMap(entry => {
    const row = object(entry), input = object(row?.input);
    const fba = asText(input?.fba);
    if (!fba || (input?.store_id != null && String(input.store_id) !== storeId)) return [];
    const status = asText(row?.status);
    const attempts = Array.isArray(row?.attempts) ? row.attempts : [];
    const byProvider = new Map((status === "unresolved" || (status === "pending" && !row?.provider) ? attempts : []).map(item => {
      const attempt = object(item);
      const provider = asText(attempt?.provider);
      const error = object(attempt?.error), message = asText(error?.message);
      const status = isFeiwoMissingRecord(provider, error, message) ? "no_shipment" : asText(attempt?.status);
      return [provider, { provider, status, message }];
    }));
    return [{
      fba, warehouse: asText(input?.expected_warehouse),
      status: status === "pending" && attempts.length ? "matching" : status,
      retryAt: asText(row?.next_query_at) || (status === "pending" ? asText(data.blocked_until) : ""),
      providerHint: asText(input?.provider_hint),
      attempts: [...byProvider.values()],
    }];
  });
}

function conciseReviewWording(row: ReportRow): ReportRow {
  if (typeof row.reason !== "string") return row;
  let reason = row.reason.trim()
    .replaceAll("尾程仅有标签记录、尚未收件", "已生成尾程运单，承运商尚未收到包裹")
    .replace(/(?:^|[。；;])\s*(?:需待收件后复核是否需要调整|当前时段不可编辑[，,]\s*改期核验结束)(?=[。；;]|$)/gu, "");
  const noEta = row.decision === "无预计送达日" || (row.decision === "待补齐改期依据" && !row.eta_first && !row.eta_last
    && !row.delivered_date && !/受阻|未核实|待核实/u.test(asText(row.tracking_status))
    && /(?:^|[，,。；;])\s*(?:暂|也)?无预计送达日(?:期)?(?=[。；;，,]|$)/u.test(reason));
  if (noEta) reason = reason.replace(/(?:^|[，,；;。])\s*(?:暂|也)?无预计送达日(?:期)?(?=[。；;]|$)/gu, "");
  reason = reason.replace(/^[。；;]\s*/u, "").trim();
  return { ...row, decision: noEta ? "无预计送达日" : row.decision, reason: reason || null };
}

export function parseReview(value: unknown) {
  const data = object(value);
  const rows = (entries: unknown, fields: readonly string[], required: readonly string[]): ReportRow[] => {
    if (!Array.isArray(entries)) throw new Error("Invalid FBA review rows");
    return entries.map(entry => {
      const row = object(entry);
      if (!row || required.some(field => !asText(row[field]).trim())) throw new Error(`Missing review row fields: ${required.join(", ")}`);
      return Object.fromEntries(fields.map(field => {
        const cell = row[field];
        return [field, typeof cell === "string" || typeof cell === "number" ? cell : null];
      }));
    });
  };
  return {
    review: rows(data?.review_rows, reviewFields, ["store", "fba"]).map(conciseReviewWording),
    tracking: rows(data?.logistics_rows, trackingFields, ["store", "fba", "tracking_number"]),
  };
}

export async function readLogisticsJson(run: LogisticsTurn, name: string): Promise<unknown> {
  const api = filesApi(), request_id = crypto.randomUUID();
  try {
    const preview = await api.call({ operation: "prepare", input: {
      ref: { kind: "workspace", session_id: run.sessionId, path: `${run.output}/${name}` },
      request_id, mode: "text",
    } });
    const parts: string[] = [];
    let offset = 1;
    const limit = 200;
    for (;;) {
      const page = await api.readText(preview.handle, { offset, limit });
      if (page.version !== preview.metadata.version) throw new Error("File changed; reload preview");
      parts.push(page.text);
      if (page.eof) return JSON.parse(parts.join(""));
      if (page.next <= offset) throw new Error("Preview returned an invalid next line");
      offset = page.next;
    }
  } catch (error) {
    if (failureOf(error).kind === "not_found") return undefined;
    throw error;
  } finally {
    await api.call({ operation: "release", input: { request_id } }).catch(() => {});
  }
}
