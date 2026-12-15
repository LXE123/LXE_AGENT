/** Isolated ordinary browser window for capturing a response during navigation. */
import { createHash, randomUUID } from "node:crypto";
import { BrowserWindow, session } from "electron";
import { browserDiagnostic } from "./browser-diagnostics";
import { browserTimeoutMs, browserUrl, navigateBrowserPage, withinBrowserDeadline } from "./browser-navigation";
import { armBrowserResponse } from "./browser-response";
import type { BrowserSession } from "./browser-session-host";
import { ensureLogisticsLogin, logisticsSites, type LogisticsCredential, type LogisticsSite } from "./logistics-browser";

type Options = { origins?: readonly string[]; account?: {
  site: LogisticsSite;
  partition: string;
  hasMultipleEnabledProfiles: boolean;
  credential: () => LogisticsCredential | null;
} };
const initializedProfiles = new WeakSet<Electron.Session>();
const activeAccounts = new Set<string>();
const nextslsSessions = new WeakMap<Electron.Session, { origin: string; name: string | null; cookies: string }>();
const nextslsPath = "/rest/tms/wos/shipment/lists";
const nextslsRowFields = [
  "shipment_id", "shipment_number", "service", "to_address_name", "to_address_country",
  "to_warehouse_code", "parcel_count", "outer_carrier", "depot_id", "created",
] as const;

function nextslsSite(site: LogisticsSite) {
  if (site !== logisticsSites.wesa && site !== logisticsSites.tiantai) {
    throw new Error("Cached NextSLS shipment query is only supported for Wesa and TianTai");
  }
  return site;
}

function companyName(value: unknown): string {
  if (typeof value !== "string" || value.length < 2 || value.length > 200 || value.trim() !== value) {
    throw new Error("Expected the logistics company name (2–200 characters)");
  }
  return value;
}

export class ElectronPageBrowserSession implements BrowserSession {
  private readonly profile: Electron.Session;
  private window: BrowserWindow | undefined;
  private readonly secrets = new Set<string>();
  private closed = false;

  constructor(readonly ownerSessionId: string, private readonly headless = false, private readonly options: Options = {}) {
    if (options.account && activeAccounts.has(options.account.partition)) {
      throw new Error("This logistics account already has an open temporary browser");
    }
    this.profile = session.fromPartition(options.account?.partition ?? `lxe-browser-${randomUUID()}`, { cache: false });
    if (!initializedProfiles.has(this.profile)) {
      this.profile.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      this.profile.setPermissionCheckHandler(() => false);
      this.profile.on("will-download", event => event.preventDefault());
      initializedProfiles.add(this.profile);
    }
    if (!options.account) this.openWindow();
    if (options.account) activeAccounts.add(options.account.partition);
  }

  private openWindow(): BrowserWindow {
    if (this.window) {
      if (this.window.isDestroyed()) throw new Error("Temporary browser window is closed");
      return this.window;
    }
    const window = new BrowserWindow({
      show: !this.headless,
      width: 1440,
      height: 1000,
      webPreferences: {
        session: this.profile, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        backgroundThrottling: false,
      },
    });
    window.setMenuBarVisibility(false);
    const contents = window.webContents;
    const guard = (event: Electron.Event, url: string): void => {
      try { this.pageUrl(url); } catch { event.preventDefault(); }
    };
    contents.on("will-navigate", guard);
    contents.on("will-redirect", guard);
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    this.window = window;
    return window;
  }

  get profilePartition(): string | undefined { return this.options.account?.partition; }
  get closeOnDisconnect(): boolean { return Boolean(this.options.account || this.options.origins); }

  private pageUrl(value: string): string {
    const url = browserUrl(value);
    const origins = this.options.account?.site.origins ?? this.options.origins;
    if (origins && !(origins as readonly string[]).includes(new URL(url).origin)) {
      throw new Error(`Logistics browser origin rejected: ${new URL(url).origin}`);
    }
    return url;
  }

  get currentUrl(): string {
    return this.window && !this.window.isDestroyed() ? this.window.webContents.getURL() : "";
  }

  diagnostic(error: unknown) {
    return browserDiagnostic(error, this.secrets);
  }

  async invoke(operation: string, args: Record<string, unknown>): Promise<unknown> {
    if (this.closed) throw new Error("Temporary browser session is closed");
    const timeout = browserTimeoutMs(args.timeout ?? 30000);
    if (operation === "query_cached_nextsls_shipment" && this.options.account) {
      return this.queryCachedNextslsShipment(nextslsSite(this.options.account.site), args, timeout);
    }
    if (operation === "verify_nextsls_company" && this.options.account) {
      const site = nextslsSite(this.options.account.site);
      const name = companyName(args.account_name);
      const { origin, pathname } = new URL(this.pageUrl(this.currentUrl));
      if (!pathname.startsWith("/tms/wos/") || pathname.replace(/\/$/u, "") === site.login) {
        throw new Error(`Cannot verify company outside the NextSLS business page: ${origin}${pathname}`);
      }
      if (!this.window || this.window.isDestroyed()) throw new Error("No NextSLS business page is available");
      const visible = await withinBrowserDeadline(this.window.webContents.executeJavaScript(`location.origin === ${JSON.stringify(origin)}
        && location.pathname === ${JSON.stringify(pathname)}
        && Boolean(document.body?.innerText.includes(${JSON.stringify(name)}))`), timeout, "Company verification timed out");
      if (visible !== true) throw new Error("Expected company is not visible on the NextSLS business page");
      return { verified: await this.rememberNextslsSession(origin, name) };
    }
    if (operation === "ensure_logistics_login" && this.options.account) {
      const { site, credential, hasMultipleEnabledProfiles } = this.options.account;
      const window = this.openWindow();
      const login = await ensureLogisticsLogin(window.webContents, site, credential, value => this.secrets.add(value), () => window.show(), timeout);
      if (!hasMultipleEnabledProfiles && (site === logisticsSites.wesa || site === logisticsSites.tiantai)) {
        try {
          await this.rememberNextslsSession(new URL(this.pageUrl(this.currentUrl)).origin, null);
        } catch (error) {
          nextslsSessions.delete(this.profile);
          return { ...login, cache_error: this.diagnostic(error) };
        }
      }
      return login;
    }
    const scripted = this.options.origins || this.options.account;
    if (operation === "navigate" && scripted) {
      const url = this.pageUrl(String(args.url));
      await navigateBrowserPage(this.openWindow().webContents, url, timeout);
      return null;
    }
    if (operation === "evaluate" && scripted) {
      if (typeof args.source !== "string" || !Array.isArray(args.values)) throw new Error("Browser evaluation requires source and a values array");
      const { origin, pathname } = new URL(this.pageUrl(this.currentUrl));
      const login = this.options.account?.site.login;
      if (login && pathname.replace(/\/$/u, "") === login) throw new Error(`Logistics login required: ${origin}${pathname}`);
      const source = `new Promise((resolve, reject) => {
        if (location.origin !== ${JSON.stringify(origin)}) return reject(new Error("Page origin changed before evaluation"));
        if (location.pathname !== ${JSON.stringify(pathname)}) return reject(new Error("Page path changed before evaluation"));
        (function () { ${args.source}\n }).apply(null, [...${JSON.stringify(args.values)}, resolve]);
      })`;
      return withinBrowserDeadline(this.openWindow().webContents.executeJavaScript(source), timeout, `Temporary browser evaluation timed out after ${timeout} ms`);
    }
    if (operation !== "navigate_capture" || this.options.account) throw new Error(`Unsupported browser operation: ${operation}`);
    const url = this.pageUrl(String(args.url));
    const expected = browserUrl(String(args.response_url)).split("?")[0];
    const method = String(args.method ?? "POST").toUpperCase();
    const contents = this.openWindow().webContents;
    const capture = await armBrowserResponse(contents, timeout,
      (candidate, actualMethod) => candidate.href.split("?")[0] === expected && actualMethod === method,
      error => this.diagnostic(error));
    try {
      const navigation = await navigateBrowserPage(contents, url, timeout);
      if (navigation && navigation.status >= 400) {
        return { ...navigation, method: "GET", stage: "page_navigation" };
      }
      return await capture.response;
    } finally {
      capture.cancel();
      if (capture.ownsDebugger && !contents.isDestroyed() && contents.debugger.isAttached()) {
        contents.debugger.detach();
      }
    }
  }

  private async cookieIdentity(origin: string): Promise<string> {
    const cookies = await this.profile.cookies.get({ url: origin + nextslsPath });
    if (!cookies.length) return "";
    const identity = cookies.map(cookie => JSON.stringify([cookie.domain, cookie.path, cookie.name, cookie.value])).sort();
    return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  }

  private async rememberNextslsSession(origin: string, name: string | null): Promise<boolean> {
    const cookies = await this.cookieIdentity(origin);
    if (cookies) nextslsSessions.set(this.profile, { origin, name, cookies });
    else nextslsSessions.delete(this.profile);
    return Boolean(cookies);
  }

  private async queryCachedNextslsShipment(
    site: ReturnType<typeof nextslsSite>, args: Record<string, unknown>, timeout: number,
  ): Promise<unknown> {
    const { fba } = args;
    if (typeof fba !== "string" || !/^FBA[A-Z0-9]{7,61}$/u.test(fba)) {
      throw new Error("Expected a complete uppercase FBA shipment number");
    }
    const singleProfile = this.options.account?.hasMultipleEnabledProfiles === false && args.account_name === null;
    const name = singleProfile ? null : companyName(args.account_name);
    const page = args.page ?? 1;
    const mode = args.query_mode ?? "all";
    if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > 1000) throw new Error("Invalid NextSLS page");
    if (mode !== "all" && (site !== logisticsSites.wesa || mode !== "delivered")) throw new Error("Invalid NextSLS query mode");
    const proof = nextslsSessions.get(this.profile);
    if (!proof || proof.name !== name || proof.cookies !== await this.cookieIdentity(proof.origin)) {
      return { cache_status: singleProfile ? "session_not_ready" : "company_not_verified" };
    }
    const { origin } = proof;
    const payload = mode === "all"
      ? { timeLimit: 0, page, activeTab: "all", keywords: fba, isActiveTab: site === logisticsSites.wesa ? "delivered" : "in_transit", init: 1, scenes: 0 }
      : { timeLimit: 0, page, pageSize: 30, keywords: fba, isActiveTab: "delivered",
        service: "", btnType: "", config: "", country: "", created_daterange: "", def_fields: "",
        delivered_daterange: "", depot_id: "", name: "", picking_daterange: "", pickup_depot_id: "",
        postcode: "", restart: 0, scenes: 0, store_id: "", to_warehouse_code: "" };
    const signal = AbortSignal.timeout(timeout);
    const response = await this.profile.fetch(origin + nextslsPath, {
      method: "POST", credentials: "include", redirect: "error", signal,
      headers: { "Content-Type": "application/json;charset=utf-8", Origin: origin, Referer: `${origin}${site.path}` },
      body: JSON.stringify(payload),
    });
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let text = "", bytes = 0;
    if (reader) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 2 * 1024 * 1024) throw new Error("NextSLS shipment response exceeded 2 MiB [truncated]");
          text += decoder.decode(value, { stream: true });
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
      text += decoder.decode();
    }
    let data;
    try { data = JSON.parse(text); }
    catch (error) {
      if (response.status === 401) {
        nextslsSessions.delete(this.profile);
        return { cache_status: "auth_rejected", http_status: 401, error: this.diagnostic(error) };
      }
      throw new Error(`NextSLS HTTP ${response.status}: ${this.diagnostic(error).message}`);
    }
    const rows: unknown = data?.data?.components?.gridView?.table?.dataSource;
    const rejected = response.status === 401 || (response.ok && data?.success === 0 && data?.errorCode === 10001);
    if (rejected) nextslsSessions.delete(this.profile);
    let fieldsTruncated = false;
    const bounded = (value: unknown) => {
      if (typeof value === "string") {
        if (value.length <= 8000) return value;
        fieldsTruncated = true;
        return value.slice(0, 8000) + " [truncated]";
      }
      if (value === null || ["number", "boolean", "undefined"].includes(typeof value)) return value;
      return { invalid_type: Array.isArray(value) ? "array" : "object" };
    };
      const grid = data?.data?.components?.gridView;
      const pagination = grid?.table?.pagination;
      const tabs = grid?.tabs;
      const invalidRow = (row: unknown) => !row || typeof row !== "object" || Array.isArray(row);
      return {
        cache_status: rejected ? "auth_rejected" : "queried", source_origin: origin,
        http_status: response.status, content_type: response.headers.get("content-type") ?? "",
        business_success: bounded(data?.success), error_code: bounded(data?.errorCode), info: bounded(data?.info),
        errors: data?.errors == null || (Array.isArray(data.errors) && !data.errors.length)
          || (typeof data.errors === "object" && !Object.keys(data.errors).length) ? data?.errors : this.diagnostic(JSON.stringify(data.errors)).message,
        list_present: Array.isArray(rows), row_count: Array.isArray(rows) ? rows.length : null,
        rows_truncated: Array.isArray(rows) && rows.length > 100,
        invalid_row: Array.isArray(rows) && rows.some(invalidRow),
        rows: Array.isArray(rows) ? rows.slice(0, 100).map(row => invalidRow(row) ? null :
          Object.fromEntries(nextslsRowFields.filter(field => Object.hasOwn(row, field)).map(field => [field, bounded(row[field])]))) : [],
        fields_truncated: fieldsTruncated,
        pagination: pagination && { page: bounded(pagination.page), pageSize: bounded(pagination.pageSize), total: bounded(pagination.total) },
        tabs: tabs && { activeTab: bounded(tabs.activeTab), items: Array.isArray(tabs.items) ? tabs.items.slice(0, 20).map(
          (item: { value?: unknown; label?: unknown } | null) => ({ value: bounded(item?.value), label: bounded(item?.label) }),
        ) : [] },
      };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    if (this.options.account) {
      try {
        this.profile.flushStorageData();
        await this.profile.cookies.flushStore();
      } finally {
        this.secrets.clear();
        this.closed = true;
        activeAccounts.delete(this.options.account.partition);
      }
      return;
    } else {
      await this.profile.closeAllConnections();
      await this.profile.clearStorageData();
      await this.profile.clearCache();
    }
    this.secrets.clear();
    this.closed = true;
  }
}
