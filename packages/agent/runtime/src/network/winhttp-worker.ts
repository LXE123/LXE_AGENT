/** Loaded only inside the Windows proxy worker. All native calls and GetLastError run on its thread. */
// The CommonJS entry exposes static native imports that Bun embeds in the standalone CLI.
const koffi: typeof import("koffi").default = require("koffi");
import { join } from "node:path";
import { parentPort } from "node:worker_threads";
import type { WinHttpRequest, WinHttpSettings } from "./winhttp-client";

const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const winhttp = koffi.load(join(system32, "winhttp.dll"));
const kernel = koffi.load(join(system32, "kernel32.dll"));
const lastError = kernel.func("uint32_t __stdcall GetLastError()");
const globalFree = kernel.func("void * __stdcall GlobalFree(void *value)");

// WinHTTP owns the allocation; Koffi copies the UTF-16 string before calling GlobalFree.
const ownedString = koffi.disposable("str16", (pointer: unknown) => { if (pointer) globalFree(pointer); });
const settingsType = koffi.struct({ autoDetect: "int32", pacUrl: ownedString, proxy: ownedString, bypass: ownedString });
const proxyInfo = koffi.struct({ access: "uint32", proxy: ownedString, bypass: ownedString });
const autoOptions = koffi.struct({
  flags: "uint32", detectFlags: "uint32", pacUrl: "str16", reserved: "void *", reservedFlags: "uint32", autoLogon: "int32",
});
const readConfig = winhttp.func("__stdcall", "WinHttpGetIEProxyConfigForCurrentUser", "int32",
  [koffi.out(koffi.pointer(settingsType))]);
const open = winhttp.func("void * __stdcall WinHttpOpen(str16 agent, uint32_t access, str16 proxy, str16 bypass, uint32_t flags)");
const close = winhttp.func("int32_t __stdcall WinHttpCloseHandle(void *handle)");
const getProxy = winhttp.func("__stdcall", "WinHttpGetProxyForUrl", "int32",
  ["void *", "str16", koffi.pointer(autoOptions), koffi.out(koffi.pointer(proxyInfo))]);

function lookup(request: WinHttpRequest): WinHttpSettings {
  if (request.kind === "settings") {
    const config: WinHttpSettings = {};
    if (!readConfig(config)) {
      const code = lastError();
      // No current-user settings: follow WinHTTP's WPAD discovery path.
      if (code === 2) return { autoDetect: true };
      throw new Error(`WinHttpGetIEProxyConfigForCurrentUser: Win32 error ${code}`);
    }
    return { ...config, autoDetect: Boolean(config.autoDetect) };
  }

  const session = open("LXE Agent", 1 /* NO_PROXY */, null, null, 0);
  if (!session) throw new Error(`WinHttpOpen: Win32 error ${lastError()}`);
  try {
    const opts = request.pacUrl
      ? { flags: 2 /* CONFIG_URL */, pacUrl: request.pacUrl, autoLogon: 1 }
      : { flags: 1 /* AUTO_DETECT */, detectFlags: 3 /* DHCP | DNS_A */, autoLogon: 0 };
    const result: WinHttpSettings & { access?: number } = {};
    if (!getProxy(session, request.url, opts, result)) {
      throw new Error(`WinHttpGetProxyForUrl: Win32 error ${lastError()}`);
    }
    if (result.access === 1) return {};
    if (result.access === 3 && result.proxy) return { proxy: result.proxy };
    throw new Error(`WinHttpGetProxyForUrl: unexpected access type ${result.access} or empty proxy list`);
  } finally {
    close(session);
  }
}

parentPort!.on("message", (request: WinHttpRequest) => {
  try {
    parentPort!.postMessage({ settings: lookup(request) });
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
