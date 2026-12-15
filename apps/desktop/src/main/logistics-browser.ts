import type { WebContents } from "electron";
import { browserTimeoutError, navigateBrowserPage, withinBrowserDeadline } from "./browser-navigation";

export const logisticsSites = {
  wesa: { origins: ["http://wsaexp.nextsls.com", "https://wsaexp.nextsls.com"], path: "/tms/wos/home", login: "/tms/wos/login" },
  tiantai: { origins: ["http://ttaiex.nextsls.com", "https://ttaiex.nextsls.com"], path: "/tms/wos/home", login: "/tms/wos/login" },
  yuntuo: { origins: ["https://vip.yjtms.com:11000"], path: "/customer/trackquery/", login: "/viplogin" },
} as const;

export type LogisticsSite = (typeof logisticsSites)[keyof typeof logisticsSites];
export type LogisticsCredential = { login_username: string; password: string };
export const publicLogisticsOrigins = {
  ups: ["https://www.ups.com"],
  fedex: ["https://www.fedex.com"],
} as const;

export async function ensureLogisticsLogin(
  contents: WebContents,
  site: LogisticsSite,
  readCredential: () => LogisticsCredential | null,
  rememberSecret: (value: string) => void,
  showWindow: () => void,
  timeout: number,
) {
  const deadline = Date.now() + timeout;
  const remaining = () => deadline - Date.now();
  const navigate = (path: string, origin: string = site.origins[0]) => navigateBrowserPage(contents, origin + path, remaining());
  const page = () => {
    const url = new URL(contents.getURL());
    if (!(site.origins as readonly string[]).includes(url.origin)) throw new Error(`Unexpected logistics origin: ${url.origin}`);
    return url;
  };
  const loginPage = (url: URL) => url.pathname.replace(/\/$/u, "") === site.login;
  const business = (url: URL) => !loginPage(url)
    && (site.login === "/viplogin" ? url.pathname === site.path || url.pathname === "/home" : url.pathname.startsWith("/tms/wos/"));
  const evaluate = (source: string) => withinBrowserDeadline(contents.executeJavaScript(source), remaining(), "Logistics login page evaluation timed out");
  const wait = async <Value>(read: () => Promise<Value | null>, description: string): Promise<Value> => {
    while (remaining() > 0) {
      const value = await read();
      if (value !== null) return value;
      await new Promise(resolve => setTimeout(resolve, Math.min(250, Math.max(0, remaining()))));
    }
    const url = page();
    throw browserTimeoutError(`Timed out waiting for ${description} at ${url.origin}${url.pathname}`);
  };

  const currentUrl = contents.getURL();
  // Keep a login page that the provider has already shown. Reopening the
  // business URL can display its shell before it redirects back to login.
  const alreadyAtLogin = currentUrl && currentUrl !== "about:blank" && loginPage(page());
  let ready = false;
  if (!alreadyAtLogin) {
    await navigate(site.path);
    ready = await wait(async () => {
      const url = page();
      if (loginPage(url)) return false;
      if (!business(url)) return null;
      const hasPassword = await evaluate("Boolean(document.querySelector('input[type=password]'))");
      return !hasPassword;
    }, "the logistics business or login page");
  }
  const ensureQueryPage = async () => {
    if (site.login === "/viplogin" && page().pathname !== site.path) {
      await navigate(site.path, page().origin);
      await wait(async () => page().pathname === site.path ? true : null, "the tracking query page");
    }
  };
  if (ready) {
    await ensureQueryPage();
    return { authenticated: true, login_attempted: false, status: "already_authenticated" };
  }

  if (!loginPage(page())) await navigate(site.login, page().origin);
  showWindow();
  const credential = readCredential();
  if (credential) {
    rememberSecret(credential.password);
    const controls = `
      const visible = element => element.getClientRects().length && !element.disabled;
      const password = [...document.querySelectorAll('input[type=password]')].find(visible);
      const container = password?.closest('form') || document;
      const username = [...container.querySelectorAll('input[type=text],input[type=email],input[type=tel],input:not([type])')].find(visible);
      const submit = [...container.querySelectorAll('button,input[type=submit],input[type=button]')].find(element =>
        visible(element) && ['登录','login','login_login','signin'].includes((element.textContent || element.value || '').replace(/\\s+/g, '').toLowerCase()));
    `;
    await wait(async () => await evaluate(`(() => { ${controls} return Boolean(password && username && submit); })()`) || null,
      "the logistics login form");
    await evaluate(`(() => {
      if (location.origin !== ${JSON.stringify(page().origin)} || location.pathname !== ${JSON.stringify(page().pathname)})
        throw new Error("Logistics login page changed before credential submission");
      ${controls}
      if (!username || !password || !submit) throw new Error("Logistics login form changed before credential submission");
      const fill = (element, value) => {
        element.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value);
        element.dispatchEvent(new Event('input', {bubbles: true}));
        element.dispatchEvent(new Event('change', {bubbles: true}));
      };
      fill(username, ${JSON.stringify(credential.login_username)});
      fill(password, ${JSON.stringify(credential.password)});
      setTimeout(() => submit.click(), 0);
    })()`);
  }
  await wait(async () => business(page()) &&
    !await evaluate("Boolean(document.querySelector('input[type=password]'))") ? true : null,
  "the logistics login to complete");
  await ensureQueryPage();
  return { authenticated: true, login_attempted: Boolean(credential), status: "authenticated" };
}
