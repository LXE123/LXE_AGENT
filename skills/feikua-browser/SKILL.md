---
name: feikua-browser
description: 在 Windows 或 macOS 上管理飞跨浏览器（Feikua）的店铺窗口。用户指定飞跨，或业务流程依赖飞跨时，用于检查环境、查找和接管店铺、打开或关闭窗口、读取网页、截图和执行店铺自动化脚本。
metadata:
  name_zh: 飞跨浏览器
  type: feikua_browser
---

# 飞跨浏览器

通过 `exec` 调用内置的 `lxeskill feikua`。Windows 和 macOS 使用同一套命令，页面操作由 CLI 通过 Selenium 完成。业务 Skill 提供了流程脚本时，沿用它的输入和交付要求。

## 检查环境

飞跨客户端需要在执行命令的电脑上运行并登录。首次使用或连接异常时检查环境。

```text
lxeskill feikua doctor
```

- 查看 `data` 中的 `ready`、`api_available`、`store_count` 和 `driver`。Mac 上若 `accessibility_trusted=false`，请用户在「系统设置 → 隐私与安全性 → 辅助功能」授权启动 CLI 的应用，再复查。
- 打开、关闭和执行脚本使用当前 LXE 会话提供的 `LXE_AGENT_SESSION_ID`。无需另装飞跨官方 CLI。
- 逐行读取标准输出。遇到 `type="progress"`，根据 `stage` 和 `message` 说明进度。命令仍在运行时继续等待或轮询原进程，直到收到最后一条 `type="result"`，再按 `ok` 判断成败。失败时同时查看 `data` 里已完成的步骤及 `error.code`、`error.message`。

## 定位与接管店铺

```text
lxeskill feikua store list --keyword "Shopee"
lxeskill feikua store status --name "示例店铺"
```

`list` 省略关键词可列出全部店铺。从 `data.stores` 读取 `name`、`shop_id` 和 `reported_status`。同一任务沿用已核实的飞跨 `shop_id`，用实际值替换示例中的 `<shop_id>`。也可用唯一完整店名 `--name` 代替 `--shop-id`，两者只传一个。匹配多家且无法确定目标时请用户选择。Mac 按原生窗口标题识别，同名店铺即使有 ID 也可能无法区分。

`store status` 不启动店铺。结合返回的 `data.browser` 决定下一步。

- `attachable=true` 表示已核对进程和调试端点。要进入店铺或窗口还停在检测页时执行 `store open`。目标网页已经打开时可直接执行脚本。
- `running=false` 且 `data.reported_status=idle` 时，任务需要进入该店铺才执行打开命令。
- 窗口已运行但无法接管时，保留原窗口。手动打开的店铺可能没有调试端口。若需重新打开，请用户先保存工作并关闭原窗口，核实空闲后再用 CLI 打开。
- 同一店铺的命令串行执行。遇到 `store_busy` 时等当前操作结束，再查询状态。

```text
lxeskill feikua store open --shop-id "<shop_id>"
```

`store open` 启动或复用指定窗口，自动通过 Selenium 等待飞跨检测。三项通过、IP 匹配、店名和按钮状态核实后，CLI 最多点击一次「打开店铺」。若用户已勾选自动打开选项，CLI 等待飞跨自行打开。已有普通网页时直接复用。

- 成功后根据 `data.page.host` 核对站点。`data.action` 的 `opened` / `reused` 描述窗口，`data.page.state` 的 `opened` / `existing` 区分本次点击后出现的网页和已有或自动打开的网页。只有确认业务页内容后才能判断账号是否登录。
- `store_check_failed` 时按 `data.detection.checks` 告知用户哪些检测失败，保留窗口等用户处理线路。`store_check_timeout` 时查看检测进度和按钮状态。若出现 `verification_required`，等用户完成登录或验证。
- `data.start_accepted=true` 表示飞跨已接受启动请求。若 `data.click_attempted=true` 或收到 `store_page_timeout`，先核对当前页面，避免重复点击。`store_page_ambiguous` 时请用户确认目标页，已知主机名可直接使用 `script run --tab-host`。

`store open` 和 `script run` 共用 ChromeDriver 缓存，按实际 Chromium 版本匹配，未命中时直连 Google 官方源下载。进度看 `downloaded_bytes`，已知总大小时也有 `total_bytes` 和 `percent`。`store status` 不下载驱动。

## 执行网页脚本

```text
lxeskill feikua script run --shop-id "<shop_id>" --script-file "workflow.js"
lxeskill feikua script run --shop-id "<shop_id>" --tab-host seller.example.com --script-file "report.js" --params-file "params.json"
```

- 脚本只连接已运行的店铺。默认选择唯一的 HTTP(S) 网页。没有普通网页时可用唯一的 `about:blank`。检测页和扩展页不能作为脚本起点。
- 已知目标站点时，用实际主机名替换 `seller.example.com`，不带协议、端口或路径。`script_tab_missing` 时检查目标网页是否已打开。若只剩检测页，执行 `store open`。遇到登录、验证码或安全验证时暂停，等用户处理。`script_tab_ambiguous` 时用 `--tab-host` 精确筛选。若同一主机仍有多个标签，请用户只保留一个目标页。
- 控制脚本拥有本机进程权限，只运行可信的 UTF-8 `.js` 文件。使用桌面端提供的 Node.js，独立运行时需能从 PATH 找到 `node`。入口脚本和可选的 JSON 对象参数文件相对命令工作目录解析。路径含空格时用双引号。

入口是异步函数体，直接使用 `browser`、`params`、`await` 和 `return`。`params` 默认为 `{}`。用户要求查看目标页并截图时，将下面的内容写入工作区的 `workflow.js`，再执行第一条脚本命令。

```javascript
const title = await browser.evaluate(() => document.title);
const screenshot = await browser.screenshot();
return { title, screenshot };
```

按任务需要组合下列方法，逐步等待结果。跨页操作由控制脚本编排。

- `browser.navigate(url)` 等待导航完成，动态内容需按页面实际条件检查。
- `browser.evaluate(fn, args)` 在网页中执行函数。用第二个参数传值，页面函数无法读取 Node 闭包。可使用 `document`、`deepQuerySelector`、`deepQuerySelectorAll`、`deepClosest`。
- `browser.runScriptFile(path, args)` 在网页执行独立 JS 函数体，以 `params` 读取参数。`browser.uploadFile(selector, path)` 为唯一匹配的文件输入框选择文件。两者的相对路径都从控制脚本所在目录解析。
- `await browser.download(() => browser.runScriptFile("./download.js", params))` 等待并归档一个文件。下载期间该店铺浏览器临时使用独立目录，避免在同店其他标签同时下载。

成功时用 `data.result` 核对业务结果，`files` 汇总 `data.downloads` 和 `data.screenshots`。按需用 `read` 查看截图，用 `send_files` 交付用户要求的文件。总时限含驱动下载，默认 360 秒，`--timeout-sec` 可设为 1～600 秒。

若在匹配或下载驱动时失败，保留店铺，按实际报错排查网络或缓存。恢复后重试原命令。若 `data.script_dispatched=true`、已进入脚本执行阶段或进程中断且结果不明，先核实页面和业务状态，避免重复提交。

## 关闭店铺

仅当用户明确要求关闭时执行。

```text
lxeskill feikua store close --shop-id "<shop_id>"
```

若返回 `stop_unverified`，用 `store status` 复核进程。主控已报空闲时，窗口仍可能在等待下载退出确认，请用户核对未完成的下载后处理弹窗。
