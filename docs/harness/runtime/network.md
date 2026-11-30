# Harness HTTP 与系统代理

Harness 的模型请求（含摘要、标题和 DeepSeek Files 上传）、HTTP MCP 请求、MCP OAuth 发现、注册、令牌交换和续期共用 `harnessFetch`。桌面启动的 Agent 和独立 `agent-cli` 使用相同规则，不依赖 Electron 网络接口。

## 代理选择

本机回环地址直接连接。其他 HTTP/HTTPS 请求按运行平台选择代理。

### Windows

1. agent-cli 在进程内的工作线程调用 `WinHttpGetIEProxyConfigForCurrentUser` 读取当前用户的系统配置。设置了 PAC 脚本时，先让 WinHTTP 针对请求 URL 求值。启用了自动检测时，若此前尚未得出结果，再通过 WPAD 发现代理。没有当前用户配置记录时也尝试 WPAD。
2. 自动代理未得出结果时，使用系统手动代理和绕过名单。只要系统给出了可用代理或明确直连，就按该结果发送。系统关闭代理且未配置自动发现，也属于明确直连。
3. 系统查询失败、超时，或自动发现失败且没有可用手动配置时，检查环境变量。`NO_PROXY` 命中则直连，否则先取目标协议对应的 `HTTP_PROXY` 或 `HTTPS_PROXY`，再取 `ALL_PROXY`。都没配置就尝试直连。支持小写变量，Windows 回退时优先使用大写名称。

系统配置查询的等待上限为 3 秒，自动代理另有共 5 秒的等待预算。相同 URL 的并发请求共用一次解析。系统代理和明确直连的结果缓存 60 秒，系统不可用的结果缓存 5 秒。在这 5 秒内，每次请求仍会按当时的环境变量决定如何发送。

### macOS 和其他平台

先检查环境变量，包含 `NO_PROXY`，同名变量小写优先。macOS 在没有环境代理时使用 `scutil --proxy` 的全局手动 HTTP/HTTPS 配置和绕过名单，查询缓存 5 秒。其他平台在没有环境代理时直接连接。

HTTP 重定向按新 URL 重新选择代理；跨源跳转移除 Authorization、Cookie 等敏感头，保留调用方取消信号。调用方指定 `redirect: "error"` 或 `"manual"` 时继续遵循原行为，MCP OAuth 请求仍禁止自动跳转。

代理请求通过 Bun fetch 发送；显式直连使用独立的 Undici Agent。原因是项目固定的 Bun 1.4.2 会忽略 `proxy: false` 并重新读取环境代理，不能靠该选项保证绕过规则生效。两种传输都保留 TLS 校验和流式响应。

## 范围与诊断

支持 HTTP/HTTPS 代理，系统手动绕过名单支持主机通配符、IP/CIDR 和 `<local>` 简单主机名。`exec` 启动的外部程序和 stdio MCP 子进程自行处理网络。公司统计上传使用专用直连传输。

`runtime.network` 的 debug 事件 `http_request_route` 记录目标 origin、路由来源（environment/system/bypass/direct）和代理 origin。Windows 查询出错时，`windows_proxy_resolution_failed` 同时记录失败的函数、系统返回的 Win32 错误码或等待超时、耗时以及最终路由来源。请求路径、查询参数、认证头和代理密码均不进入路由日志。选好路由之后的连接错误返回给调用方，网络层不会因发送失败而换路重发。

从仓库根目录运行 `bun test packages/agent/runtime/test/network` 验证路由与传输。在 Windows 上，该命令也会调用本机 WinHTTP。[统一请求](../../../packages/agent/runtime/src/network/fetch.ts) · [Windows 代理选择](../../../packages/agent/runtime/src/network/windows-proxy.ts) · [WinHTTP 绑定](../../../packages/agent/runtime/src/network/winhttp-worker.ts)
