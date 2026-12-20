import { expect, test } from "bun:test";
import { networkInterfaces } from "node:os";
import { createLogger } from "@lxe/core";
import { createHarnessFetch } from "../../src/network/fetch";
import { createWindowsRouteResolver, windowsProxyRoute } from "../../src/network/windows-proxy";
import { queryWinHttp, type WinHttpRequest, type WinHttpSettings } from "../../src/network/winhttp-client";

const silent = createLogger("winhttp-test", { write: () => {} });
const url = new URL("https://api.example.com/first");
const unavailable = async () => { throw new Error("WinHttpGetIEProxyConfigForCurrentUser: Win32 error 5"); };

test("Windows DIRECT, system proxies and system bypass rules win over environment settings", async () => {
  const env = { HTTPS_PROXY: "http://explicit:9090", NO_PROXY: "*" };
  const route = (settings: WinHttpSettings) => createWindowsRouteResolver(env, silent, async () => settings)(url);
  expect(await route({})).toEqual({ proxy: false, source: "direct" });
  expect(await route({ proxy: "http=first:80;https=secure:3128" })).toEqual({ proxy: "http://secure:3128/", source: "system" });
  expect(await route({ proxy: "system:3128", bypass: "printer;*.example.com" })).toEqual({ proxy: false, source: "bypass" });
  expect(windowsProxyRoute(new URL("https://printer"), { proxy: "system:3128", bypass: "<local> *.corp" }).source).toBe("bypass");
  expect(windowsProxyRoute(url, { proxy: "SOCKS5 a:1; HTTPS b:2; DIRECT" }).proxy).toBe("https://b:2/");
  expect(windowsProxyRoute(url, { proxy: "DIRECT; PROXY b:2" }).proxy).toBe(false);
});

test("PAC, WPAD and manual are tried in order; an explicit automatic DIRECT ends discovery", async () => {
  const attempts: WinHttpRequest[] = [];
  const settings = { autoDetect: true, pacUrl: "http://config.example/proxy.pac", proxy: "manual:3128" };
  let wpadWorks = false;
  const route = createWindowsRouteResolver({ HTTPS_PROXY: "http://env:8080" }, silent, async request => {
    attempts.push(request);
    if (request.kind === "settings") return settings;
    if (!request.pacUrl && wpadWorks) return {};
    throw new Error("WinHttpGetProxyForUrl: Win32 error 12180");
  });
  expect((await route(url)).proxy).toBe("http://manual:3128/");
  expect(attempts).toEqual([{ kind: "settings" }, { kind: "automatic", url: url.href, pacUrl: settings.pacUrl }, { kind: "automatic", url: url.href }]);
  wpadWorks = true;
  expect((await route(new URL("/second", url))).source).toBe("direct");

  const pac = createWindowsRouteResolver({}, silent, async request => {
    if (request.kind === "settings") return settings;
    expect(request.pacUrl).toBe(settings.pacUrl);
    return { proxy: "PROXY from-pac:3128" };
  });
  expect((await pac(url)).proxy).toBe("http://from-pac:3128/");
});

test("unavailable discovery uses protocol, ALL_PROXY, NO_PROXY or direct and records the real cause", async () => {
  const lines: string[] = [];
  const logger = createLogger("winhttp-test", { write: line => lines.push(line) });
  const env = { HTTPS_PROXY: "http://env:3128", https_proxy: "http://lower:3128", ALL_PROXY: "http://all:8080", NO_PROXY: ".internal" };
  const route = createWindowsRouteResolver(env, logger, unavailable);
  expect((await route(new URL("https://user:password@api.example.com/private?token=secret"))).proxy).toBe("http://env:3128/");
  expect((await route(new URL("http://api.example.com"))).proxy).toBe("http://all:8080/");
  expect((await route(new URL("https://service.internal"))).source).toBe("bypass");
  expect((await createWindowsRouteResolver({}, logger, unavailable)(url)).source).toBe("direct");
  expect(lines.join()).toContain("Win32 error 5");
  for (const value of ["password", "private", "secret"]) expect(lines.join()).not.toContain(value);
  const brokenPac = createWindowsRouteResolver(env, silent, async request => {
    if (request.kind === "settings") return { autoDetect: true };
    throw new Error("WinHttpGetProxyForUrl: Win32 error 12180");
  });
  expect((await brokenPac(url)).source).toBe("environment");
});

test("PAC decisions share concurrent work and cache by full URL for 60 s, failures for 5 s", async () => {
  let calls = 0, time = 0, works = true;
  const route = createWindowsRouteResolver({}, silent, async request => {
    if (request.kind === "settings") return { autoDetect: true };
    calls++;
    if (!works) throw new Error("WinHttpGetProxyForUrl: Win32 error 12180");
    return { proxy: "p:3128" };
  }, () => time);
  await Promise.all([route(url), route(url)]);
  expect(calls).toBe(1);
  await route(new URL("?v=2", url));
  expect(calls).toBe(2);
  works = false;
  time = 59_999;
  expect((await route(url)).source).toBe("system");
  time++;
  expect((await route(url)).source).toBe("direct");
  time += 4_999;
  await route(url);
  expect(calls).toBe(3);
  works = true;
  time++;
  expect((await route(url)).source).toBe("system");
  expect(calls).toBe(4);
});

test("a failed WinHTTP lookup still sends the original POST through the environment proxy or directly", async () => {
  const received: string[] = [];
  // Bind one local interface so the direct request exercises discovery even on Windows.
  const address = Object.values(networkInterfaces()).flat().find(entry => entry?.family === "IPv4" && !entry.internal)?.address;
  if (!address) throw new Error("This network integration test needs a local non-loopback IPv4 interface");
  const server = Bun.serve({ hostname: address, port: 0, async fetch(req) {
    received.push(await req.text());
    return new Response("delivered");
  } });
  let lookups = 0;
  const winHttp = () => { lookups++; return unavailable(); };
  try {
    const viaProxy = createHarnessFetch({ platform: "win32", environment: { HTTP_PROXY: server.url.origin }, logger: silent, winHttp });
    expect(await (await viaProxy("http://does-not-resolve.invalid/test", { method: "POST", body: "proxied" })).text()).toBe("delivered");
    const direct = createHarnessFetch({ platform: "win32", environment: {}, logger: silent, winHttp });
    expect(await (await direct(server.url, { method: "POST", body: "direct" })).text()).toBe("delivered");
    expect(lookups).toBe(2);
    expect(received).toEqual(["proxied", "direct"]);
  } finally { server.stop(true); }
});

test("abort during WinHTTP discovery stops the send, and a selected proxy's transport error is returned once", async () => {
  const result = Promise.withResolvers<WinHttpSettings>();
  let sends = 0;
  const failure = new Error("socket closed");
  const fetch = createHarnessFetch({ platform: "win32", environment: {}, logger: silent, winHttp: () => result.promise,
    fetch: async () => { sends++; throw failure; } });
  const abort = new AbortController();
  const pending = fetch(url, { signal: abort.signal });
  abort.abort();
  await expect(pending).rejects.toBe(abort.signal.reason);
  result.resolve({ proxy: "system:8080" });
  expect(sends).toBe(0);
  await expect(fetch(url, { method: "POST", body: "once" })).rejects.toBe(failure);
  expect(sends).toBe(1);
});

test.skipIf(process.platform !== "win32")("native WinHTTP reads the current user's configuration and preserves Win32 errors", async () => {
  expect(typeof (await queryWinHttp({ kind: "settings" }, 3000)).autoDetect).toBe("boolean");
  await expect(queryWinHttp({ kind: "automatic", url: "not-a-url", pacUrl: "not-a-url" }, 3000))
    .rejects.toThrow(/WinHttpGetProxyForUrl: Win32 error [1-9]\d*/);
}, 10_000);

test.skipIf(process.platform !== "win32")("native WinHTTP evaluates a local PAC and distinguishes PROXY from DIRECT", async () => {
  const script = 'function FindProxyForURL(url, host) { return host === "proxy-test.example" ? "PROXY 127.0.0.1:17880" : "DIRECT"; }';
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(script,
    { headers: { "content-type": "application/x-ns-proxy-autoconfig" } }) });
  try {
    const lookup = (host: string) => queryWinHttp({ kind: "automatic", url: `https://${host}/x`, pacUrl: server.url.origin + "/fixture.pac" }, 5000);
    expect((await lookup("proxy-test.example")).proxy).toBe("127.0.0.1:17880");
    expect((await lookup("direct-test.example")).proxy).toBeUndefined();
  } finally { server.stop(true); }
}, 15_000);
