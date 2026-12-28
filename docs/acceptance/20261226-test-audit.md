# 源码验证与测试审查 · 2026-12-26

对照 [fecc223d](https://github.com/LXE123/LXE_AGENT/commit/fecc223dde8c8d38ef859efc72e0e481f47a6e04) 与 [2f517625](https://github.com/LXE123/LXE_AGENT/commit/2f517625173108ab5c84c2523662d002ae9b5b87)。对照后的附件测试与三组 Python 测试调整另列。以下只计源码验证，打包、签名和发布不在本次计时内。

## 时间与覆盖

以下时间为分、秒。在同一个 [Verify 工作流](../../.github/workflows/verify.yml) 中，基线手动触发 2 次，优化后的对照提交触发 2 次。对照各取这两个提交最先在 macOS 和 Windows 都完整通过的 2 次，以较晚结束的作业为准。中途失败或缺少运行机的记录另列，避免把未执行的步骤算作提速。没有新增作业、跳过项、自动重跑或允许失败的设置。

| 中位数 | 清理前 | 清理后 | 缩短 |
| --- | ---: | ---: | ---: |
| 触发至最后一个作业结束，含排队 | 22:17 | 18:35 | 16.6% |
| 两端较慢的作业，不含排队 | 22:13 | 16:01 | 27.9% |
| macOS 的 verify:source | 20:27 | 14:57 | 26.9% |
| Windows 的 verify:source | 19:04 | 12:52 | 32.5% |
| 本地完整验证 | 12:08 | 6:10 | 49.2% |
| 本地两套测试合计，不含协议和类型检查 | 12:06 | 6:09 | 49.2% |
| 本地 Bun 阶段 | 10:44 | 5:08 | 52.1% |
| 本地 Python 阶段 | 1:22 | 1:00 | 27.5% |

| 对照运行 | 完整 CI | macOS 等待 / 作业 / 验证 | Windows 等待 / 作业 / 验证 |
| --- | ---: | ---: | ---: |
| [清理前 · 51910273089](https://github.com/LXE123/LXE_AGENT/actions/runs/51910273089) | 21:58 | [0:04 / 21:54 / 21:19](https://github.com/LXE123/LXE_AGENT/actions/runs/51910273089/job/160493722777) | [0:06 / 18:37 / 17:14](https://github.com/LXE123/LXE_AGENT/actions/runs/51910273089/job/160493722435) |
| [清理前 · 51915568212](https://github.com/LXE123/LXE_AGENT/actions/runs/51915568212) | 22:36 | [0:05 / 20:13 / 19:35](https://github.com/LXE123/LXE_AGENT/actions/runs/51915568212/job/160510574040) | [0:04 / 22:32 / 20:53](https://github.com/LXE123/LXE_AGENT/actions/runs/51915568212/job/160510573757) |
| [清理后 · 52029317482](https://github.com/LXE123/LXE_AGENT/actions/runs/52029317482) | 16:44 | [0:03 / 15:45 / 15:10](https://github.com/LXE123/LXE_AGENT/actions/runs/52029317482/job/160871675867) | [0:03 / 16:41 / 14:51](https://github.com/LXE123/LXE_AGENT/actions/runs/52029317482/job/160871676097) |
| [清理后 · 52031206937](https://github.com/LXE123/LXE_AGENT/actions/runs/52031206937) | 20:26 | [5:05 / 15:21 / 14:44](https://github.com/LXE123/LXE_AGENT/actions/runs/52031206937/job/160877880307) | [0:04 / 12:17 / 10:53](https://github.com/LXE123/LXE_AGENT/actions/runs/52031206937/job/160877880517) |

<details>
<summary>查看另 20 次运行，包括中间提交和无法计入对照的记录</summary>

以下有 6 次双平台通过，4 次至少一个平台没有分配到运行机。其他记录至少有一项验证失败。中间提交用于定位问题，各自的代码不同，不能按这组结果推算最终失败率。

| 运行 | 提交 | macOS | Windows | 说明 |
| --- | --- | --- | --- | --- |
| [51921901997](https://github.com/LXE123/LXE_AGENT/actions/runs/51921901997) | `4f472bd3` | 通过 | 通过 | 中间提交 4f472bd3 的双平台验证通过，计入排队后耗时 20 分 19 秒。 |
| [51928629693](https://github.com/LXE123/LXE_AGENT/actions/runs/51928629693) | `b43c6ae4` | 通过 | 通过 | 第二个中间提交 b43c6ae4 的首次双平台验证通过，含排队 19 分 34 秒。 |
| [51930894464](https://github.com/LXE123/LXE_AGENT/actions/runs/51930894464) | `b43c6ae4` | 通过 | 失败 | 同一提交再次运行，Windows 引用动效断言失败，未执行 Python，排除在完整耗时对照之外。 |
| [51935404117](https://github.com/LXE123/LXE_AGENT/actions/runs/51935404117) | `3792b4df` | 失败 | 失败 | 第三个中间提交 3792b4df 双平台失败，Windows 出现真实锁文件写入错误，macOS 侧栏未在预期时间挂起，未执行 Python。 |
| [51942624244](https://github.com/LXE123/LXE_AGENT/actions/runs/51942624244) | `68ec890d` | 失败 | 通过 | 第四个中间提交 68ec890d 的 Windows 作业通过。macOS 仍遇到侧栏挂起超时，没有执行 Python。 |
| [51949118874](https://github.com/LXE123/LXE_AGENT/actions/runs/51949118874) | `b7606061` | 通过 | 通过 | 第五组 b7606061 两次双平台验证均通过，第 1 次含排队 20 分 33 秒。 |
| [51951424744](https://github.com/LXE123/LXE_AGENT/actions/runs/51951424744) | `b7606061` | 通过 | 通过 | 第五组第 2 次含排队 15 分 34 秒。相同提交本地发现滚轮输入已送达却报错。 |
| [51960109040](https://github.com/LXE123/LXE_AGENT/actions/runs/51960109040) | `b36e3624` | 通过 | 失败 | 第六组 b36e3624 的 macOS 通过。Windows 等待 HTML 预览释放超时，未执行 Python。 |
| [51976676084](https://github.com/LXE123/LXE_AGENT/actions/runs/51976676084) | `033d28ef` | 失败 | 通过 | 第七组 033d28ef 的 Windows 作业通过，macOS 报文件卡片标题溢出，未执行 Python。 |
| [51979177002](https://github.com/LXE123/LXE_AGENT/actions/runs/51979177002) | `033d28ef` | 失败 | 失败 | 同一提交第二次在 macOS 遇到相同的文件标题错误，Windows 删除工作区后焦点恢复超时。两个平台均未执行 Python。 |
| [51986472822](https://github.com/LXE123/LXE_AGENT/actions/runs/51986472822) | `3605f874` | 通过 | 通过 | 第八组 3605f874 首次双平台通过，含排队 21 分 14 秒。 |
| [51989154351](https://github.com/LXE123/LXE_AGENT/actions/runs/51989154351) | `3605f874` | 未分配 | 通过 | 第八组 3605f874 的第二次运行中，Windows 验证通过，GitHub 报告没有分配到 macOS 托管机，作业未执行任何步骤。保留此次记录，另触发一次双平台运行补足对照。 |
| [51991344009](https://github.com/LXE123/LXE_AGENT/actions/runs/51991344009) | `3605f874` | 失败 | 通过 | 第八组补测，Windows 通过。macOS 工作台交互组超过 45 秒，未进入 Python，保留失败并继续排查。 |
| [51996568380](https://github.com/LXE123/LXE_AGENT/actions/runs/51996568380) | `bea0c663` | 失败 | 通过 | 第九组 bea0c663 的 Windows 通过。macOS 工作台用例已通过，侧栏更新对话框多出一层，未运行 Python。 |
| [52005997367](https://github.com/LXE123/LXE_AGENT/actions/runs/52005997367) | `538197de` | 未分配 | 通过 | 538197de 的 Windows 作业通过。GitHub 未能分配 macOS 托管机，15 分钟后取消，执行 0 步。这一次没有双平台用时。 |
| [52008228985](https://github.com/LXE123/LXE_AGENT/actions/runs/52008228985) | `538197de` | 失败 | 通过 | 第十组的 Windows 验证通过。macOS 复现窄栏工具组折叠时的几何断言错误，未运行 Python。 |
| [52013410898](https://github.com/LXE123/LXE_AGENT/actions/runs/52013410898) | `667e7f85` | 未分配 | 通过 | 667e7f85 的 Windows 作业通过。GitHub 未给 macOS 作业分配执行机，未执行测试，故不计作完整运行。 |
| [52015606567](https://github.com/LXE123/LXE_AGENT/actions/runs/52015606567) | `667e7f85` | 失败 | 通过 | 第十一组中，Windows 通过，macOS 的界面测试通过，网关进程退出用例的两个定时器顺序出错，未执行 Python。 |
| [52020539998](https://github.com/LXE123/LXE_AGENT/actions/runs/52020539998) | `9325766e` | 未分配 | 失败 | 第十二组 Windows 的 MCP 续期和 SQLite 迁移测试均达到 10 秒上限。macOS 未分配运行机，没有双平台用时。 |
| [52023027224](https://github.com/LXE123/LXE_AGENT/actions/runs/52023027224) | `9325766e` | 通过 | 通过 | 同一提交两端均通过，含排队用时 16 分 01 秒。随后精简这两项测试的准备步骤。 |

</details>

| 平台 | 清理前 Bun | 清理后界面 / 其他 Bun | 清理前 Python | 清理后 Python | Bun 平台跳过 | Python 平台跳过 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| macOS | 17:31 | 12:16 / 4:59 | 2:45 | 2:29 | 32 | 7 |
| Windows | 16:07 | 9:26 / 9:10 | 2:46 | 3:00 | 45 | 14 |

Bun 和 pytest 表中的时间取测试工具输出的中位数。清理后的界面和其他 Bun 分别执行 125、290 个文件，同时开始，不叠加耗时。跳过数列出每轮原有数量，前后相同。

等待从工作流触发算到该平台作业开始，作业含安装依赖和准备运行环境，验证只算 `bun run verify:source`。两端并行，单次完整 CI 的耗时是两端各自等待与作业之和中较长的一个。

本地在同一台 Apple Silicon Mac、同一工作区连续运行。清理前、十二组中间提交、优化后的对照提交各 10 轮。Bun 1.4.2，Python 3.12.10。每轮按 [package.json](../../package.json) 的顺序分别执行协议检查、TS 边界检查、类型检查、完整 Bun 测试和 Python 测试。逐步记录单调时钟和退出码，某步报错也继续采集其他步骤。Python 沿用 4 个进程，设置 `PYTEST_ADDOPTS="--durations=0 --durations-min=0"` 取得用例明细。提前准备当前工作区的 fd、Node 和 Office Kit，准备时间只计入线上作业。

| 本地轮次 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 清理前 | 13:22 | 13:02 | 12:42 | 12:52 | 13:00 | 11:35 | 10:21 | 10:25 | 10:26 | 10:19 |
| 中间版本一 | 5:55 | 5:56 | 5:58 | 5:58 失败 | 5:56 | 5:52 | 5:59 | 7:26 失败 | 6:10 | 5:57 |
| 中间版本二 | 5:55 | 5:56 | 5:54 | 5:55 | 5:50 | 5:44 | 5:47 | 5:43 | 5:46 | 5:53 |
| 中间版本三 | 5:57 | 5:53 | 5:56 | 5:52 | 5:49 | 5:49 | 5:47 | 5:48 | 5:51 | 5:54 |
| 中间版本四 | 5:49 | 5:46 | 5:47 | 5:55 | 5:53 | 5:50 | 5:47 | 5:44 | 5:47 | 5:52 |
| 中间版本五 | 6:15 | 6:14 | 6:07 | 6:02 失败 | 6:08 | 6:08 | 6:05 失败 | 6:11 | 6:17 | 6:17 |
| 中间版本六 | 6:31 失败 | 6:23 | 7:48 | 7:56 | 7:50 | 7:50 | 8:00 | 8:25 失败 | 8:09 | 8:00 失败 |
| 中间版本七 | 8:24 | 8:08 | 7:58 | 7:52 | 7:56 | 7:52 | 7:58 | 7:54 | 8:02 | 8:08 |
| 中间版本八 | 6:21 | 6:20 | 6:17 | 6:14 | 6:18 失败 | 6:13 | 6:16 | 6:15 | 6:13 | 6:14 |
| 中间版本九 | 6:09 | 6:09 | 6:13 | 6:09 | 6:10 | 6:09 | 6:10 | 6:13 | 6:13 | 4:00 失败 |
| 中间版本十 | 6:10 | 6:09 | 6:09 | 6:08 | 6:09 | 6:13 | 6:09 | 6:10 | 6:08 | 6:11 |
| 中间版本十一 | 6:10 | 6:10 | 6:10 | 6:08 | 6:08 | 6:09 | 6:08 | 6:08 | 6:11 | 6:09 |
| 中间版本十二 | 6:08 | 6:10 | 6:08 | 6:12 | 6:09 | 6:10 | 6:07 | 6:10 | 6:08 | 6:08 |
| 清理后 | 6:09 | 6:12 | 6:11 | 6:07 | 6:10 | 6:08 | 6:08 | 6:11 | 6:11 | 6:11 |

每轮收集 6,618 → 6,579 个用例，净减少 39 个。Bun 为 3,614 → 3,595，pytest 为 3,004 → 2,984。两组均有 548 个测试文件，平台跳过 23 → 23 个。按测试文件和用例名核对，参数化用例按实际收集数计算。一个 Electron 用例可以包含几十项交互检查。两组各 10 轮均通过，未观察到同名用例交替通过和失败。

按标题核对，旧标题下减少 78 个收集项，其中 14 个直接删除，20 个由现有场景覆盖，44 个归并或改名。新标题、扩展参数和 2 个新增回归用例共增加 39 个收集项。保留同名用例、仅精简内部步骤的修改不计入数量差。

本地 10 轮累计验证时间从 118:04 降至 61:39。仅计算 Bun 和 Python，10 轮累计从 117:39 降至 61:21。基线的前几轮明显较慢。单独取各组最后 5 轮，中位数从 10:25 到 6:11，缩短 40.7%。这里没有随机交替运行两组代码，负载、缓存和测试顺序可能影响差距。线上每组两次的对照反映本次改动的整体效果，不能把节省的时间都归给删除用例。

另在优化后的对照提交执行一次串行对照，完整验证用时 9:10，其中 `bun run test` 用时 8:09。串行与并行入口的收集项和跳过项一致。这是单次抽查，不计入前面的各组中位数。对这台 Mac 的验证进程及子进程每 4 秒采样，串行 1 轮和并行 10 轮观察到的最高 RSS 合计分别为 3.83 GiB 和 4.49 GiB。共享页会重复计算，采样间的尖峰也可能漏掉。低内存环境可以在类型检查完成后依次执行 `bun run test` 和 `bun run test:py-tools`。

<details>
<summary>查看中间版本的失败、复现方法和修复证据</summary>

### 中间版本出现的偶发失败

在 [4f472bd3](https://github.com/LXE123/LXE_AGENT/commit/4f472bd39944aae081a6de2748dcf67d4120758b) 的第 4 轮，[conversation-contracts.cjs](../../apps/dashboard/test/behavior/conversation-contracts.cjs) 的模型列表滚动断言失败。过去 30 天同一断言也有 6 条 CI 失败记录，包括 [#226 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/45865895556/job/140068510348) 和 [#359 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/49852555115/job/153615518807)。为避免把中间结果算作最终效果，上表保留这一整组数据，前后对照只比较基线与最终代码。

单独重放旧测试 135 次，没能复现断言失败，但有 131 次在菜单动画仍在运行时就准备滚动。现在先确认弹层已打开、动画结束且鼠标坐标命中列表，通过 Chromium 注入一次滚轮事件，再检查滚动位置改变、最后一个选项从不可见变成可见。新方式在独立场景通过 80 次，包含相邻交互的完整分组通过 8 次。故意阻止滚动后能捕获失败。这个实验验证了断言的检测能力，无法确定历史现场的唯一原因。

同一组第 8 轮，[renderer.test.ts](../../apps/dashboard/test/features/workspace-apps/renderer.test.ts) 用时 96.58 秒，Electron 退出码为 0，没有返回第一个场景的完成记录。旧测试到 90 秒会终止子进程，但没有记录是否触发。单独让隐藏窗口暂停绘制，原测试 2 次都卡在等待渲染帧，主动结束进程也会返回 0。单独设置后台不降速的 4 次仍然卡住。无法从原日志确认这就是当时的原因。

现在直接读取两套主题的计算样式和布局，只在确实需要截图时等待绘制。相同隐藏条件下 6 次均通过。人为移除阴影能检出错误，开启截图也能得到两张图。保留原来的超时限制，并在超时或没有完成记录时给出实际步骤和进程输出。

第二组中间提交 [b43c6ae4](https://github.com/LXE123/LXE_AGENT/commit/b43c6ae4ed94dbca41bf24bfc6522889b7d44f27) 本地 10 轮均通过。首次双平台 CI 通过，再次运行时 [Windows 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51930894464/job/160559428374) 只收到了四个预期动效中的三个，缺少输入框引用行的 opacity 过渡事件。Windows 随即结束验证，没有执行 Python。不能把缺少步骤的运行计为提速。

旧测试等固定帧数就移除监听。独立 Electron 窗口中，把确认键送达或过渡事件送达监听器分别推迟 200 毫秒，两种情况各 3 次均能重现缺少同一事件的断言。现在先核对输入框内出现正确的引用内容，再等实际过渡事件。只有未收到预期事件时才会额外等待，最多 1.5 秒，仍按原有选择器和属性核对。两种延迟各通过 5 次，正常 10 次，关闭动效 3 次。启用动效但人为禁止引用行过渡，3 次均正确报错。CI 的原始日志没有精确的事件时间，不能确定当时哪个环节变慢。

### 这轮测试发现的程序错误

第三组中间提交 [3792b4df](https://github.com/LXE123/LXE_AGENT/commit/3792b4dfb8b3a10bf3d9ae3ff5a07a62fcd1723e) 在这台 Mac 的 10 轮中全部通过。[Windows 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51935404117/job/160573696107) 的三路并发认证却在 `stream.flush()` 报出 `PermissionError`，和 [#322 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48892923940/job/150363896006) 指向同一行。这个测试保留为有效测试。锁文件的修复已[单独提交](https://github.com/LXE123/LXE_AGENT/commit/3893f16e6ef32bd3de86b5b8193a3d40601d00e3)。

原逻辑先向空锁文件写一个标记，再尝试加锁。当另一个调用已经锁住第一个字节时，写入可能在进入等待前就失败。[Python 文档](https://docs.python.org/3.12/library/msvcrt.html#msvcrt.locking)和 [微软文档](https://learn.microsoft.com/en-us/cpp/c-runtime-library/reference/locking?view=msvc-170)都说明允许锁定超出文件末尾的区域。[进程锁](../../python/lxeskill_cli/shared/process_lock.py)改为先获取同一范围的锁，再由持有者初始化标记。保留原有的路径、文件格式、超时和解锁规则。

在 Windows 独立目录中，普通并发刷新在改动前后分别跑了 100 次，均通过。用真实文件锁先占住空文件第一个字节，等三路认证都尝试获取锁后才释放。旧实现在 10 轮中均出现同样的权限错误，新实现在 10 轮中都只刷新一次，另外两个调用复用结果。使用测试账号和模拟的登录结果，不访问真实服务。独立进程在不等待的情况下，旧实现抛权限错误，新实现按约定报告锁等待超时，释放后均能再次取得锁。

新增 [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) 的 `test_contender_waits_without_writing_to_a_locked_empty_file`，控制竞争时机，不依赖机器速度。Windows 旧代码报告权限错误。macOS 旧代码虽然超时，但会提前改写文件。修复版在两端都通过。另在 Mac 定向验证了文件路径、认证锁、马帮 TMS、雅仓的 340 项测试，其中 338 项通过、2 项跳过。

同次 [macOS 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51935404117/job/160573695842) 的侧栏浏览器在 5 秒内没有挂起页签，未运行后续 Python 阶段。这条记录与此前网络请求 `/early` 没有收到完成事件是两个不同问题。

[页签生命周期测试](../../apps/desktop/test/fixtures/browser-lifecycle.ts)调整宽度后立即触发挂起检查。应用会先判断页面内是否有未提交的编辑。1.5 秒内没有结果时，保守地保留页面，60 秒后才重新检查。用真实 Electron 让页面在检查前连续忙 1.74 秒，旧测试 3 次均达到 5 秒的超时。现在先从页面读回实际宽度再触发挂起。模拟繁忙时 5 次通过，普通情况 8 次通过，故意保留未提交内容时 2 次均未发生挂起，断言如期失败。没有调长超时或让应用跳过安全检查。这个对照复现了相同的报错，不能断言 CI 的页面当时也在执行长任务。

复测时，挂起和恢复三轮都通过，第三轮还碰到[缩放后点击](../../apps/desktop/test/fixtures/browser-resize.ts)读回 0 次。单独运行旧场景 20 次出现 1 次同样的问题。记录表明只发送了一次按下、松开和点击，命中了目标，断言刚读到 0，再读时已经是 1。修改后只等待页面回报次数，最多 2 秒，不重发点击，仍断言精确次数。新测试正常运行 60 次通过。延迟松开鼠标 165 毫秒，旧测试 4 次均误报，新测试 5 次均通过。故意点击空白处的 2 次都正确失败。

### 将使用窗口的测试放在一起

第四组中间提交 [68ec890d](https://github.com/LXE123/LXE_AGENT/commit/68ec890d119c825e6e70dc5450aac2829103d797) 在本地通过 10 轮，[Windows 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51942624244/job/160596403701)也通过。但 [macOS 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51942624244/job/160596403412) 仍在同一个挂起断言失败。读取宽度只解决了前述实验中的时序问题。

对照两次失败的时间戳，侧栏测试都与申请前台焦点的 `app-frame` 同时运行。前几次有重叠也曾通过，原始输出不足以确定是否因争抢前台资源而失败。现在把 dashboard 和桌面浏览器测试放入同一进程顺序执行，让它们不再同时操作真实窗口。页签仍需经过应用本身的未提交编辑检查，验证挂起、恢复和视口。未改应用的限时与节流策略。

### 页面已经滚动，应用却报告没有收到滚轮事件

第五组中间提交 [b7606061](https://github.com/LXE123/LXE_AGENT/commit/b76060613177707c23fe2ff73d792a922557e210) 的[第一次](https://github.com/LXE123/LXE_AGENT/actions/runs/51949118874)和[第二次](https://github.com/LXE123/LXE_AGENT/actions/runs/51951424744)双平台验证都通过。本地第 4、7 轮都在 [checkResize](../../apps/desktop/test/fixtures/browser-resize.ts) 报 `Could not confirm wheel delivery`。原始失败日志没有记录绘制耗时。下面是同一台 Mac 上另外复现的具体原因。

- 在 Electron 原场景中记录注册监听、两帧绘制、截图、发送和页面事件。同一个版本启动 12 个测试窗口，每次重复缩放、定位、点击、滚动 5 次。60 次操作中有 3 次误报。三次从开始到真正发出滚动分别约为 2,019、2,019 和 2,012 毫秒，页面都收到了一次可信滚轮事件并实际滚动。旧代码在监听创建后 2 秒就将其移除，甚至早于发送。
- 为控制复现条件，在滚轮准备阶段让 `capturePage` 取得画面后额外等 2,130 毫秒再返回。旧实现 6 次都误报。修复后同样 6 次都只发送一次且通过，不加延迟的 60 次也通过。这段人为等待只用于对照实验。
- [输入监听修复](https://github.com/LXE123/LXE_AGENT/commit/b36e36246a7a6396f7196c0cf076c79150b2e390) 把监听的有效期和本次操作绑定。先等页面绘制，准备好后才接受确认，发送后仍按原来的 1.5 秒检查。成功、错误或取消都会释放本次监听器。保留真实滚动，并要求页面恰好收到一次可信事件。
- 反向验证每种各做 3 次。拦下输入时仍报错，即使在绘制期间另发一次真实滚动也不会误判成功。中途取消或移除监听器时应在发送前失败。上述 12 次均未遗留活动监听器。

### 关闭 HTML 预览后有文件没有释放

第六组中间提交 [b36e3624](https://github.com/LXE123/LXE_AGENT/commit/b36e36246a7a6396f7196c0cf076c79150b2e390) 的 [Windows 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51960109040/job/160651210339) 在切换会话并关闭预览时，等待 `all handles released` 超时。[#284 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47772792712/job/146472909771) 和 [#358 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/49962479625/job/154000862574) 也出现过这一错误。[原场景](../../apps/dashboard/test/features/html-preview/runner.cjs) 仍检查窗口关闭、切换和重新加载后的资源状态。

读取文件后，应用会再次检查路径和文件版本。此时如果用户关闭页面，主进程会移除这次请求。旧代码随后仍会创建预览句柄，再次释放时已经找不到对应请求。原日志没有记录关闭与校验的精确先后，不能认定所有超时都来自同一个原因。

1. 在 macOS 和 Windows 上各对照 20 次。让第一次预览在最后的校验中等待，关闭它并打开第二个文件后再放行。10 次用不同编号，10 次复用同一编号。旧代码每次都遗留一个句柄。只加取消检查时，复用编号的 10 次又会误关新的预览。
2. [修复](https://github.com/LXE123/LXE_AGENT/commit/c6149368e5b0c8a0db1b2fe2a19762966b2b6f13) 在最后一次校验后检查取消状态，处理错误时只释放本次请求。两台机器重做同一组对照均通过，关闭新预览后没有遗留句柄或请求。[新增的定向测试](../../apps/desktop/test/file-preview.test.ts) 固定了第二种先后顺序，不需要靠休眠碰运气。
3. 另在原 Electron HTML 预览场景中，固定在最后一次校验期间切换会话。旧代码留下 1 个已取消的句柄并报出同样的释放超时。修复后连续 3 次跑完全部 12 个场景，每次都没有残留。定向检查 3 个文件的 27 项均通过。

### 本地交互测试

第六组的第 1、8 轮遇到分栏拖动超时，第 1 轮还遇到地址栏只显示域名，第 10 轮预览标签页关闭按钮的悬停超时。以下把可复现的机制和原始现场分开记录。

- 拖动复测捕获到一次额外的鼠标移动，按键状态为 0，Chromium 随即解除指针捕获。原来的拖动序列没有松开按键。现在只在模拟拖动或悬停时隐藏原生窗口，继续用 `webContents.sendInputEvent` 检验真实 Chromium 对指针捕获、宽度、提示和关闭的处理。单独拖动 7 次、整套文件预览 2 次均通过。刻意给错拖动位置或不移动到关闭按钮，两个测试仍失败。之前悬停超时没有指针轨迹，无法断定原因相同。
- 把真实聚焦延迟 120 毫秒，原检查两次都读到域名。现在先确认输入框有焦点且显示完整网址，再验证全选、撤销和提交。延迟下 3 次通过，完全不聚焦仍失败。
- 定向复测时一轮被 Mac 休眠打断。恢复后两次合跑应用框架和概览页、一次独立跑文件预览均通过。带额外追踪的试验中还遇到一次聊天区宽度出现第三个值，单独再测动效 27 次未复现，保留原来的两种宽度限制。

### 狭窄窗口里的文件卡片

第七组 [033d28ef](https://github.com/LXE123/LXE_AGENT/commit/033d28ef9f3d80dfc2de9391a4715b10e0916f2e) 的 [macOS 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51976676084/job/160703534380) 和[第二次运行](https://github.com/LXE123/LXE_AGENT/actions/runs/51979177002/job/160711476509) 都报文件标题溢出。测试设置了 300 像素的宽度上限，但模拟操作的按钮和输入框也在同一行，窗口较小时挤占了文件卡片的位置。Windows 测试机用同一组组件和样本，窗口宽度 1000 时，卡片容器只有 232 像素，文件标题只剩 68 像素，要显示状态至少需要 73 像素。原作业没有打印实际宽度，不能反推当时的具体尺寸。

在 Windows 上改变本地页面宽度，640 至 1200 像素选取的 33 个宽度中，原测试在 25 个宽度下复现溢出。只在测量时隐藏测试用的操作按钮，33 个宽度下容器都为 300 像素且三行全部符合要求。刻意增大文件名的最小宽度后，标题需要 308 像素但只有 136 像素，检查仍能拦住。现在显式确认容器宽度、标题和禁用按钮数量，保留原有的 1 像素容差。没有改应用样式。

### 删除工作区后的键盘焦点

[同一组的 Windows 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51979177002/job/160711476557) 和 [#381 的 macOS 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51017394165/job/157508525072) 都卡在删除工作区后等待“新对话”按钮获得焦点。原实现要求浏览器在下一帧恢复焦点，但 React 还没移除弹窗时，窗口外的按钮不能接收焦点。

在 Windows 上记录真实按钮聚焦、弹窗状态和当前焦点，保持原来的 8 秒限时。普通场景两版各 4 次都通过。让渲染器忙碌 35 毫秒，两版各 10 次都通过。模拟持续动画且渲染忙碌 82 毫秒，原版 8 次中有 1 次失败，调用 `focus()` 时弹窗仍处于模态，9 毫秒后才观察到移除。修复版 8 次均通过。 [修复](https://github.com/LXE123/LXE_AGENT/commit/c994da0f74ea6f00652c5d6653f8bae12a039f16) 让 React 提交删除弹窗的变更后再聚焦。原有的取消、失败重试、草稿保留和焦点检查继续执行。

### 工作台的 14 个交互场景

第八组 [3605f874](https://github.com/LXE123/LXE_AGENT/commit/3605f87427de4b56545337329b47395ada1bdf31) 的 [macOS 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51991344009/job/160750082164) 超过 45 秒。之前的 [#301 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48279641368/job/148218459691) 和 [#313 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48749708804/job/149862128213) 也在约 45 秒时结束，未返回完整的场景清单。旧日志没有标出哪一步还在执行。现在工作进程每次开始一个场景都会记录名称，超时时保留末尾日志。

在 [runner.cjs](../../apps/dashboard/test/behavior/runner.cjs) 里，原有点击助手会在获取焦点后先等两帧，点击后再等两帧。前一次等待是为了防止侧栏行滚动影响菜单定位。工作台用 DOM 直接触发控件，可以保留聚焦、点击后的渲染检查和原有时限，去掉额外的等待。置顶推荐以前可能在测试准备好下一批数据之前就已经到期。现在只暂停测试页面的时钟，确认置顶内容后再恢复，仍由应用自身定时刷新。

为了观察慢渲染的影响，在临时副本中给每次渲染等待额外增加 104 毫秒。首次原版实验触发外部保护时限，没有完整结果。在保持机器唤醒的同一条件下，修改前 372 次等待、48.86 秒，修改后均为 210 次等待、28.94 和 28.85 秒。每次均执行相同的 14 个场景。让时钟一直停在到期前，原有断言能拦住未刷新的页面。正常模式定向运行三次，用时 8.56 至 8.65 秒。这是模拟慢绘制的对照，不能确定线上每一秒的去向。

### 一次仍无法解释的 Office 取消超时

第八组本地第 5 轮，[test_office_execution.py](../../python/lxeskill_cli/tests/infra/test_office_execution.py) 发出 SIGTERM，5 秒内未等到监管进程退出。[#298 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48249734410/job/148116861325) 也有相同记录。保留原测试、时限和对子孙进程的检查。用同一个模拟程序和真实进程重放，增加超时后采集调用栈的信号处理程序。三路并发 240 次、串行 320 次，全部以 143 退出且心跳停止。没有证据把它归因于机器性能，也没有把它列为已修复。

### 侧栏多出的更新弹窗

第九组的 [macOS 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51996568380/job/160766697595) 和 [#368 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/50660206681/job/156321073571) 留下了同样的三个窗口，依次是“应用更新”“设置”“应用更新”。测试把鼠标移到更新按钮，直接调用 DOM 的 `click()`，漏掉了真实按下鼠标时取消悬浮提示的 `pointerdown`。在隐藏窗口里，如果这时等了足够久，提示会在打开弹窗后出现，按 Escape 只会收起提示。测试又能用代码点击弹窗背后的设置按钮，最终多开一层。

把按 Escape 的动作延迟 700 毫秒，旧写法 4 次都出现三个窗口。改用 Chromium 的鼠标输入，检查更新弹窗获得焦点，按一次 Escape 后确认已关闭，再打开设置。相同条件下 8 次都通过。刻意拦截 Escape 时在第一次关窗检查就失败。与工作台一起进行 3 轮正常复测，6 项均通过。

### 本机休眠与后续测试

第九组第 10 轮从 20:18:57 到 20:39:05 UTC。本机电源记录显示期间有三次休眠，共约 16 分钟。上表按单调时钟记为 4:00，不含休眠时间。Bun 报告 9 次失败，包括 MCP 超时、界面进程被终止以及构建服务退出。有两项在准备阶段就失败，未得到原有用例名。Python 仍执行完成。这一轮保留为失败记录，不将 9 个报错都算成独立的偶发缺陷。

这次中断也暴露了测试自身的清理竞态。旧请求晚到时会从共享变量中拿到已清空或已替换的进程对象。人为控制两种结束顺序，旧写法分别报错或关闭下一场景的进程。现在 [renderer.test.ts](../../apps/dashboard/test/behavior/renderer.test.ts) 只清理发起请求时使用的对象，两种顺序都保留原超时错误。后续本地验证在接电时请求系统保持唤醒，不修改 CI 的超时。

### 工具组折叠时的箭头宽度

第十组本地 10 次都通过。[macOS 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/52008228985/job/160804201647) 和 [#390 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51242997212/job/158283703558) 都报告失败计数或箭头溢出。原断言同时检查按钮宽度、箭头边界、文字遮罩和失败计数，单看日志无法区分哪一项触发。

单独运行旧场景 32 次都没有出错。在临时测试页面把箭头过渡改为 1.45 秒，12 次中 9 次复现相同断言。失败时箭头都还在旋转，测得的边界比按钮右沿多出 1.45 至 2.81 像素。现在先确认列宽确实切到 390 像素，且箭头动画已经结束，保留原有的 1 像素容差和对展开动画的检查。同样的慢动画 12 次均通过。故意让箭头永久偏右 9 像素后，两次都能拦截。没有修改实际界面的动画和尺寸。

### 终止信号与进程退出

第十一组本地 10 次通过。[macOS 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/52015606567/job/160827825208) 在等待子进程退出时误报。原测试让模拟进程在 50 毫秒后自行退出，另设 10 毫秒定时器，期望这时还未完成。如果测试线程晚恢复，两次回调可能都已执行。

在临时副本中让检查晚 75 毫秒再开始，旧测试 6 次都发生相同错误。现在先让已排队的回调运行，再由测试主动发出退出事件，直接检查事件前后进程归属。相同条件下 6 次都通过。故意让运行时跳过等待，两次均检出。没有改变实际网关的行为。

### Windows 上的授权刷新与旧库迁移超时

[第十二组 Windows 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/52020539998/job/160843636451) 出现两次 10 秒超时。MCP 续期测试还启动了图片和视频服务，后者在这次运行中用了约 2.3 秒建立连接。此前 [#245 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/46626273911/job/142568764583) 的同一测试也超时。SQLite 迁移测试前的三个相邻用例分别用时 5.0、2.7、4.4 秒。[同一提交的下一次 Windows 运行](https://github.com/LXE123/LXE_AGENT/actions/runs/52023027224/job/160851562420) 中，两项分别用时 4.11 秒和 127 毫秒。现有记录无法定位那次变慢的具体原因。

在另一台 Windows 机器上交替运行旧、新测试各 12 次。两边都通过，没复现超时。[MCP 续期](../../apps/gateway/test/orchestration/process-runtime.test.ts)只在测试配置里关闭无关的图片和视频服务，中位数从 3.61 秒到 2.24 秒。仍通过真实子进程和本地 HTTP 服务检查授权刷新与模型请求。[SQLite 迁移](../../packages/agent/runtime/test/state/storage.test.ts)用两笔事务分别创建两种旧数据，中位数从 189 毫秒到 162 毫秒，保留实际数据库的迁移、重开、消息和用量断言。注入无效的授权结果和丢失的用量标识后，两项均按预期失败。没有延长 10 秒超时，只能确认准备工作减少，不能证明这两种超时已经消失。

</details>

### PR 首轮的附件测试异常退出

[Windows 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/52037277627/job/160897573258) 中，附件回执的所有断言完成后，Electron 打印了成功标志，Bun 却读到退出码 5。此前 30 天有 7 次相同记录。在 Windows 测试机上用正常退出的样例程序对照，系统返回的 `5`、`261` 和 `0xC0000005` 在 Bun 中都显示为 `5`。仅凭 CI 日志无法确定原始退出码。

[Electron #55011](https://github.com/electron/electron/issues/55011) 记录了 Windows 在 ready 阶段立即退出时的崩溃。这个测试可以在同一轮微任务内跑完，现让 [测试进程](../../apps/desktop/test/fixtures/steering-receipts.electron.ts) 先进入事件循环，再运行原断言。父进程仍要求同时收到成功标志和退出码 0。

在另一台 Windows 机器上限制测试进程使用两个逻辑核，分别让 3 个和 4 个 Electron 实例并行。按轮交替运行原测试和调整版，每版通过 156 + 312 次。故意把提交次数从预期 2 次改为 3 次，6 次都触发断言并返回 1。Mac 上同一测试文件运行 12 轮，24 项均通过。由于对照中原版也没有复现，保留为预防性调整，具体原因仍待确认。

### 对照后复核的三组 Python 测试

三份文件从 39 项减至 38 项，全部通过。pytest 全仓收集数从 2,984 减至 2,983。保留上面的实测数据，不把这次调整计入提速。另在内存中逐一模拟 10 种错误，相关测试都能发现。

- [Amazon FBA 上传](../../python/lxeskill_cli/tests/amazon/test_amazon_fba_prepare_upload_workflow.py) 用仓储容量超限覆盖库存确认失败，检查错误原文、空通知和三份文件路径，合并掉同一步骤的超时样本。
- [马帮海运备货](../../python/lxeskill_cli/tests/mabang/test_mabang_store_msku_replenishment.py) 把 110 件改为刚好达到门槛的 30 件，与原有的 29 件不发货对照。把判断从 `<` 改成 `<=` 时，原文件的 15 项全部通过，现在恰好由 30 件用例检出。
- [马帮 WMS 拆箱](../../python/lxeskill_cli/tests/mabang/test_mabang_wms_download_cli.py) 共用测试代码，分别运行省略参数和显式指定 `auto` 两个场景。两种输入可以独立失效，均需检查交付列表指向两份拆箱文件。

## 主要耗时与改动

- 第一轮线上基线的 macOS 作业中，Bun 用了 18:20。其中界面对话和自动化页两组测试就用了约 8 分钟。现在由 `bun run test:parallel` 并行执行界面测试和其余 Bun 测试，再执行 Python。两个进程都要完成，任一失败均返回非零。`bun run test` 仍可用于串行定位。
- 自动化页的用例用时中位数在 macOS 从 134 秒降至 84 秒，在 Windows 从 107 秒降至 75 秒。仍然最慢的是 [界面行为测试](../../apps/dashboard/test/behavior/renderer.test.ts)，macOS 从 356 秒到 328 秒，Windows 从 201 秒到 203 秒。以上按各文件内通过用例的用时求和，再取两次运行的中位数。
- 两组并行后，等待时间缩短，但某些单个测试仍会变慢。比如 Windows 的 Python 阶段从 166 秒到约 180 秒，两次新记录分别约 217 秒和 143 秒。第二次对照的 macOS 又排队了 305 秒。样本不足以将这些波动归因到具体改动。
- 在 macOS 与 Windows 上核对两个 Bun 进程的文件集合无交集，并与原有 415 个文件一致。在两端各用 13 个小型样本，覆盖新增目录、子目录、相似文件名和其他测试扩展名。故意让任意一组失败，均返回退出码 1，且另一组全部完成。
- 只给需要初始状态的界面加载默认页面。让测试决定请求何时返回，明确检查取消、旧结果迟到、重试和切换会话。保留两套主题的视觉检查，持久化和错误分支不重复验证。
- 将 548 个文件按模块分成 26 组审查，逐个复核 145 条精简或删除建议。保留传入非法数据的真实校验、现行迁移和权限隔离检查。比如未指定 MCP 服务时，加载器不能从相邻的旧配置中启用命令，也不能改写用户文件。去掉对已删除命令名称的搜索，但继续验证启动网关时过滤旧环境变量。
- 对话压缩重试在管线层记录 2、4、8 秒退避，不再睡满 14 秒。运行时仍检查软、硬阈值下不会发起后续请求或覆盖历史。
- 错开 pytest 两个工作进程的收集时间 3 秒，基线因上马 XLSX 参数中的 ZIP 时间戳不同而报收集不一致。现在用固定 ID、执行时才创建文件，同样条件下三例均通过。另一组实验在已准备资源但未设置 Office 环境变量的工作区直接运行 MSKU 测试，改前 6 项失败、6 项通过，改后 12 项全部通过。用户显式提供的配置优先。
- Windows 保留真实文件关联、打开和拒绝失效应用检查，只在确认处理程序退出后等待测试文件解锁。资产命令不再同时向两个管道写冲突结果，底层 [lxeskill-client.test.ts](../../apps/desktop/test/lxeskill-client.test.ts) 分开验证非法 JSON 与仅有错误输出。MCP 验证实际失败阶段与总耗时的关系，不再要求单个阶段用掉总预算的一半。

### 用例取舍举例

| 处理对象 | 删掉或合并 | 继续验证 |
| --- | --- | --- |
| [组合 SKU](../../python/lxeskill_cli/tests/mabang/test_mabang_official_combo.py) | 新建空集合，未传给被测函数就断言它为空 | 按真实绑定关系选出正确的组合 SKU |
| [日志配置](../../packages/foundation/core/test/logging.test.ts) | 测试自己再写一遍接口，并先确认配置函数的类型 | 直接调用公开函数，检查开关、文件路径和日志内容 |
| [日志格式](../../python/lxeskill_cli/tests/infra/test_logging_config.py) | 反复给 Python 日志库传不同的名字，单独核对原名 | 在真实格式化、上下文隔离和日志写入场景核对模块信息 |
| [翻译分区](../../apps/dashboard/test/i18n.test.ts)和[界面文本](../../apps/dashboard/test/ui-text-literals.test.ts) | 要求超过 10 和 150 个文件，按键的数量推断翻译是否完整 | 核对每个中英文分区名与模块是否一一对应，并确认扫描实际包含界面目录的 TS 和 TSX |
| [标签导航](../../apps/dashboard/test/tabs-usage.test.ts) | 扫描所有源文件，检查已经删除的子导航类名 | 共享组件的使用位置、标签语义和样式规则 |
| [命令样本](../../packages/foundation/desktop-protocol/test/json-rpc.test.ts) | 对测试自己写的列表再数一遍元素 | 用类型检查保证覆盖全部命令，实际解析每条消息 |
| [凭据脱敏](../../apps/desktop/test/config-store.test.ts) | 在输出中找输入里没有的密码 | 检查真正传给应用的样本密码是否泄漏 |

临时把合并后的一个英文分区改成另一个名称，保持分区总数不变，同时让界面文本扫描遗漏所有 `.ts` 文件。旧测试 5 项都通过，新测试正好有对应的两项报错。还原输入后 5 项全部通过。

## 过去 30 天

范围为 2026-11-26 06:15:11 至 2026-12-26 06:15:11 UTC 创建的 `pull_request` 工作流。读取全部 389 次运行及各次重跑的作业记录，覆盖 176 个 PR、427 轮、854 条作业记录。优先使用运行附带的 PR 编号，缺失时按分支、提交或活动时间匹配。113 个 PR 的 266 条失败记录均取得日志。

部分重跑只执行一个平台，另一个平台可能沿用旧结果。按运行、提交、平台、开始与结束时间、结果和步骤去重，共 822 次实际执行。失败记录再核对日志逐字节相同，排除 4 条重复后，得到 262 次独立失败、460 条错误线索。[#228 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/46821201703/job/143255108845) 只有半截日志，GitHub 检查注释确认托管机器失联。一次失败可能产生多条断言，以下按工作流首轮计数。

- 排除 64 次没有失败但含取消的首轮后，137 次通过，188 次失败，首轮失败率 57.8%。其中 29 次失败伴随另一个平台取消。首轮通过的完整时间中位数为 23:24，P90 为 26:53。
- 首轮失败中有 25 次在同一提交重跑，14 次最终通过，占有结果首轮的 14/325（4.3%）。其中 6 次仅涉及测试或环境准备（6/325，1.85%），其中 5 次是测试失败（4 次文件占用、1 次 pytest 收集），1 次是下载工具失败。其余包括上面已复现的并发刷新缺陷。
- 按失败证据分类，57 次只见测试问题，12 次只见依赖准备问题。此口径包含可稳定重现的测试错误。部分提交从未重跑，重跑通过的提交也可能含有程序错误，因此不能据此给出全部无故失败的精确频率。
- 本地只使用本仓库可读的 Agent 验证记录，排除远程日志、代码搜索和无测试输出标记的命令。986 条结果中 278 条带失败信号，213 条有具体用例名，173 条匹配本次基线的 303 个测试名。包含开发中的临时失败、主动复现和截断输出，无法用来估算真实失败率。原始记录未提交。

### 逐条复核结果

按每条线索的主要证据归类。同一个作业可以涉及多类，一个问题也可能导致多项测试失败，作业列不宜相加。线索条数按去重后的作业统计。

| 线索类型 | 条数 | 涉及作业 | 样本 | 判断依据 |
| --- | ---: | ---: | --- | --- |
| 测试问题 | 189 | 111 | [#314 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48771358120/job/149936018812) | 测试进程中途退出，一次故障使多个场景缺少结果。另有 28 条检查混入容器外的布局移动，已由 [#365](https://github.com/LXE123/LXE_AGENT/pull/365) 调整测量基准。 |
| 契约变化 | 70 | 37 | [#385 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51157948415/job/157995346785) | 界面已改为状态标签，测试仍在寻找旧下拉框。 |
| 行为断言 | 59 | 58 | [#359 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/49852555115/job/153615518807) | 滚轮输入后列表没有按预期滚动。仅凭断言还不能确定是界面还是测试出错。 |
| 结果不完整 | 49 | 32 | [#226 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/45865895556/job/140083939540) | 构建或准备测试环境超时，后续场景没有完整结果。 |
| 规范检查 | 47 | 23 | [#289 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47785546494/job/146514779537) | 业务页覆盖了应由共享通知组件控制的样式。 |
| 原生集成 | 15 | 15 | [#369 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/50708350263/job/156472956524) | Electron 已打印完成标志，进程仍以 5 退出。继续同时检查标志和退出码。 |
| 依赖准备 | 14 | 14 | [#228 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/46570144975/job/142378988966) | 外部工具下载失败，尚未执行测试。 |
| 待定位 | 6 | 4 | [#318 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48881456218/job/150323840689) | 用例超时，原日志无法区分请求等待和断言失败。 |
| 复现缺陷 | 8 | 8 | [#322 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48892923940/job/150363896006) | 另行复现程序错误，例如并发写锁冲突和关闭后遗留预览句柄。 |
| 产品风险 | 2 | 2 | [#394 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51712331987/job/159859191766) | 存在未收到浏览器请求完成事件或进程探测异常的证据，尚无法认定具体原因。 |
| 运行机失联 | 1 | 1 | [#228 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/46821201703/job/143255108845) | 托管机器中断，缺少完整测试结果。 |

以下 6 次的首轮只见测试或准备阶段错误，重跑同一提交后通过。

| 失败现场 | 首次失败作业 | 处理 |
| --- | --- | --- |
| Windows 文件还在使用 | [#298 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48304267293/job/148304397395)、[#357 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/49785750177/job/153380218410)、[#366 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/50512286934/job/155859026597)、[#227 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/50638995315/job/156254649916) | 本次只等退出后的可执行文件解锁。 |
| 雅仓 XLSX 测试收集不一致 | [#349 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/49488250323/job/152348226768) | [#369](https://github.com/LXE123/LXE_AGENT/pull/369) 已修复，本次按同类问题核对上马。 |
| 下载 fd 返回 HTTP 618 | [#228 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/46570144975/job/142378988966) | 保留工具准备错误，未把它算作测试失败。 |

### 发生过失败又改动的用例

核对本地和 CI 记录后，计时对照时有 7 个曾失败的用例名不再出现。下表记录各自保护的行为和后续调整。

| 用例 | 处理 |
| --- | --- |
| [form-control-usage.test.ts](../../apps/dashboard/test/form-control-usage.test.ts) 和 [notice-usage.test.ts](../../apps/dashboard/test/notice-usage.test.ts)，各 1 项 | 删除文件数和组件出现次数的下限。[#245](https://github.com/LXE123/LXE_AGENT/pull/245) 移除旧页面后撞到这些下限。仍检查共享组件的使用方式和真实样式限制。 |
| [control-scale.test.ts](../../apps/dashboard/test/control-scale.test.ts)，2 项 | 合并为一处检查共享控件确实使用四档高度，其他源码只能引用规定尺寸。 |
| [input-assets.test.ts](../../apps/desktop/test/input-assets.test.ts)，1 项 | 分别检查业务错误和下层管道行为，避免让 stdout、stderr 争先。 |
| [router.test.ts](../../apps/gateway/test/orchestration/router.test.ts)，1 项 | 改为直接检查无法追加消息时按照各自路由排队。 |
| [test_browser_auth_service_cookie_expiry.py](../../python/lxeskill_cli/tests/auth/test_browser_auth_service_cookie_expiry.py)，1 项 | 计时对照时移除了重复的有效会话样本。[#396](https://github.com/LXE123/LXE_AGENT/pull/396) 将它改为单独检查没有固定过期时间的 `signed` Cookie，合入最新主分支后保留这项测试。 |

## 有效测试（good tests）

共标记 55 个有效测试。50 个有历史复现、修复或设计检查依据，另有 3 个原有用例在本次复现了侧栏滚动、预览释放与删除工作区后的焦点问题，还新增了 2 个定向回归测试。另列 3 个待查风险。网络事件与已确认的滚动问题由同一个侧栏集成用例检查，这里按行为分别登记。

以下用例名与清理后的实跑清单逐项核对。复现缺陷表示有复现或修复前失败的记录。修复保护表示有针对该问题的断言，可能与修复同时加入。设计规则单列，以免将每条样式约束误计为一个业务故障。另列仍需确认的风险，不因重跑成功而删除。

这次还抽样核实了删减之后的检测能力。

- 在 Bun 测试进程内临时注入两种错误。让压缩管线在连续空摘要后漏报失败，[context.test.ts](../../packages/agent/runtime/test/engine/context.test.ts) 正确发现缺少 `summary_failed`。让运行时忽略硬阈值下的压缩失败，[runtime.test.ts](../../packages/agent/runtime/test/engine/runtime.test.ts) 正确发现多调用一次摘要。每次只有对应的那个用例失败，原代码的 4 个用例均通过。
- 在独立 pytest 进程中临时换回 [a3245c67](https://github.com/LXE123/LXE_AGENT/commit/a3245c67ca5b9eb55b71ccaf5c6a3e9c0bc8dea5) 的技能命名脚本、[1228e469](https://github.com/LXE123/LXE_AGENT/commit/1228e469f5cdc006d0b49ac3e03f86e3e7d6f96f) 的文件锁和库存导出代码、[39f05a71](https://github.com/LXE123/LXE_AGENT/commit/39f05a7109d52f45757d0a58aef19f664688de77) 的必需 Cookie 列表。两种权限掩码（022 和 077）下，4 个测试函数展开为 6 项，旧实现均失败，当前实现均通过。其中文件权限原本设为 0600，恰与 077 下新建文件的默认权限相同，旧代码也能通过。改用 0400 后能检出此回归。
- 用 [#91](https://github.com/LXE123/LXE_AGENT/pull/91) 修复涉及的 6 个文件覆盖临时副本中的对应文件，运行本分支的 7 个界面规范测试文件。[da914e5f](https://github.com/LXE123/LXE_AGENT/commit/da914e5f3e0335d7f59f0c5de384a6a1a6c07e98) 的代码触发了历史日志中的 8 条断言，包括三处引用未定义的颜色变量。换为 [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) 的这 6 个文件后 18 项全部通过。两个实验只替换所述模块或文件，没有运行整套旧版应用。

### 复现过缺陷 · 15 项

| 测试文件及用例定位词 | 保护的行为 | 记录 |
| --- | --- | --- |
| [renderer.test.ts](../../apps/dashboard/test/features/file-preview/renderer.test.ts) · `file previews work` | Markdown 内容提交前触发容器尺寸变化，阅读位置无法恢复。 | [#332](https://github.com/LXE123/LXE_AGENT/pull/332) · [#331 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48974992518/job/150634281874) |
| [cds-gallery.test.ts](../../apps/dashboard/test/behavior/cds-gallery.test.ts) · `component gallery states` | 菜单关闭动画中再次打开，方向键曾无法把焦点移到菜单项。 | [#335](https://github.com/LXE123/LXE_AGENT/pull/335) · [#335 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/49002384208/job/150721927659) |
| [page.test.ts](../../apps/dashboard/test/features/automations/page.test.ts) · `automations page` | 保存后列表尚未返回时，必须能立刻编辑新保存的任务。 | [#365](https://github.com/LXE123/LXE_AGENT/pull/365) |
| [renderer.test.ts](../../apps/dashboard/test/behavior/renderer.test.ts) · `Chromium renderer behavior: conversation-content` | 缺少宽高但有 viewBox 的 SVG 图片解码成功后，仍须有实际显示尺寸。 | [#340](https://github.com/LXE123/LXE_AGENT/pull/340) |
| [deepseek-images.test.ts](../../packages/agent/runtime/test/providers/deepseek-images.test.ts) · `release its exclusive lock handle` | Windows 上，图片缓存必须等待另一个写入进程释放文件锁。 | [#270](https://github.com/LXE123/LXE_AGENT/pull/270) |
| [test_skill_creator.py](../../python/lxeskill_cli/tests/lxeskill/test_skill_creator.py) · `test_creator_and_validator_support_chinese_skill_names` | 中文技能名原先无法通过校验。三个旧验证器会拒绝的输入都必须可创建。 | [#389](https://github.com/LXE123/LXE_AGENT/pull/389) |
| [test_browser_auth_service_cookie_expiry.py](../../python/lxeskill_cli/tests/auth/test_browser_auth_service_cookie_expiry.py) · `test_expired_optional_cookies` | 可选的会员 Cookie 或 `route` 过期，不应使可用的马帮会话失效。 | [#393](https://github.com/LXE123/LXE_AGENT/pull/393)、[#396](https://github.com/LXE123/LXE_AGENT/pull/396) |
| [test_browser_auth_service_locking.py](../../python/lxeskill_cli/tests/auth/test_browser_auth_service_locking.py) · `test_three_concurrent_ensure_calls_start_one_refresh` | 三路认证只应刷新一次。#322 报告过的文件锁权限错误已在本轮 Windows 对照实验中复现。 | [#322](https://github.com/LXE123/LXE_AGENT/pull/322) · [#322 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48892923940/job/150363896006) |
| [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) · `test_lock_through_symlink_parent_contends_with_real_path` | 目录链接和真实目录必须竞争同一把锁。 | [8aefd3bb](https://github.com/LXE123/LXE_AGENT/commit/8aefd3bbd8d131993f3193ca3acdd28b20769816) |
| [test_mabang_stock_sku_export.py](../../python/lxeskill_cli/tests/mabang/test_mabang_stock_sku_export.py) · `test_repeat_stock_sku_download_preserves_mode` | 再次下载 SKU 库存时保留文件权限。 | [8aefd3bb](https://github.com/LXE123/LXE_AGENT/commit/8aefd3bbd8d131993f3193ca3acdd28b20769816) |
| [renderer.test.ts](../../apps/dashboard/test/features/html-preview/renderer.test.ts) · `HTML previews execute` | 快速切换会话再关闭时，预览句柄必须全部释放。历史两次超时。本次受控切换复现了同样的资源泄漏。 | [c6149368](https://github.com/LXE123/LXE_AGENT/commit/c6149368e5b0c8a0db1b2fe2a19762966b2b6f13) · [#358 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/49962479625/job/154000862574) |
| [browser-mcp.test.ts](../../apps/desktop/test/browser-mcp.test.ts) · `real sidebar WebContentsViews support fourteen browser operations` | 缩放后的滚轮监听不应早于输入失效。新版本确认一次真实滚动，未收到事件时仍失败。 | [b36e3624](https://github.com/LXE123/LXE_AGENT/commit/b36e36246a7a6396f7196c0cf076c79150b2e390) |
| [file-preview.test.ts](../../apps/desktop/test/file-preview.test.ts) · `release during final validation` | 在提交前关闭预览必须取消旧请求，且不能误关后续复用同一请求编号的新视图。 | [c6149368](https://github.com/LXE123/LXE_AGENT/commit/c6149368e5b0c8a0db1b2fe2a19762966b2b6f13) |
| [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) · `test_contender_waits_without_writing_to_a_locked_empty_file` | 另一个进程锁住空文件时，竞争者不能先写入标记。新用例在原实现上失败。 | [3893f16e](https://github.com/LXE123/LXE_AGENT/commit/3893f16e6ef32bd3de86b5b8193a3d40601d00e3) |
| [renderer.test.ts](../../apps/dashboard/test/behavior/renderer.test.ts) · `Chromium renderer behavior: workspace-deletion` | 删除工作区后新建对话按钮应获得焦点。让界面短暂忙碌后，旧实现尝试恢复焦点时弹窗仍开着，按钮无法响应。 | [c994da0f](https://github.com/LXE123/LXE_AGENT/commit/c994da0f74ea6f00652c5d6653f8bae12a039f16) · [#381 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51017394165/job/157508525072) |

### 保护已有修复 · 32 项

| 测试文件及用例定位词 | 保护的行为 | 记录 |
| --- | --- | --- |
| [display-controller.test.ts](../../apps/dashboard/test/features/sessions/display-controller.test.ts) · `before the send receipt never duplicates` | 发送回执晚于流式消息时，不能重复显示待发送消息。 | [#343](https://github.com/LXE123/LXE_AGENT/pull/343) |
| [query-state.test.ts](../../apps/dashboard/test/query-state.test.ts) · `a session change during the first detail read` | 第一次读取期间权限被修改，应替换过期快照。 | [#361](https://github.com/LXE123/LXE_AGENT/pull/361) |
| [skill-task-run.test.ts](../../apps/dashboard/test/features/workbench/skill-task-run.test.ts) · `outcome joins every final text` | 任务结果不能只显示最后一段正文。 | [e83e7ae3](https://github.com/LXE123/LXE_AGENT/commit/e83e7ae3138371ee5aab9921fe37b09681dd023f) |
| [skill-task-run.test.ts](../../apps/dashboard/test/features/workbench/skill-task-run.test.ts) · `outcome keeps this turn's failure` | 失败前已有正文时也要保留真实错误。 | [e83e7ae3](https://github.com/LXE123/LXE_AGENT/commit/e83e7ae3138371ee5aab9921fe37b09681dd023f) |
| [wt-claim.test.ts](../../scripts/wt-claim.test.ts) · `missing .git file` | 槽位缺少 Git 元数据时，不可把主工作区误认成任务分支。 | [f71608ae](https://github.com/LXE123/LXE_AGENT/commit/f71608ae82b44e6c1645b661f98c186ad55cfe3d) |
| [wt-claim.test.ts](../../scripts/wt-claim.test.ts) · `broken .git file` | 槽位的 Git 元数据损坏时，要保护主工作区。 | [f71608ae](https://github.com/LXE123/LXE_AGENT/commit/f71608ae82b44e6c1645b661f98c186ad55cfe3d) |
| [turn-usage-sync.test.ts](../../packages/agent/runtime/test/operations/turn-usage-sync.test.ts) · `only the active principal uploads` | 切换账号后，不得串用统计数据和上传进度。 | [#293](https://github.com/LXE123/LXE_AGENT/pull/293) |
| [test_brazil_export.py](../../python/lxeskill_cli/tests/mabang/test_brazil_export.py) · `test_inventory_export_forwards_search_token` | 巴西仓库存导出必须传入本次搜索返回的令牌。 | [#393](https://github.com/LXE123/LXE_AGENT/pull/393) |
| [test_mabang_msku_detail_api.py](../../python/lxeskill_cli/tests/mabang/test_mabang_msku_detail_api.py) · `test_resolve_auth_allows_member_cookie_on_main_host_only` | 会员 Cookie 只能随请求发送到正确的主机。 | [#393](https://github.com/LXE123/LXE_AGENT/pull/393) |
| [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) · `test_exclusive_publish_without_hard_links` | 磁盘不支持硬链接时，仍须避免覆盖已有文件。 | [#315](https://github.com/LXE123/LXE_AGENT/pull/315) |
| [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) · `test_reader_error_chain_preserves_detail` | Windows 长路径报错必须保留原始原因和可读路径。 | [#315](https://github.com/LXE123/LXE_AGENT/pull/315) |
| [renderer.test.ts](../../apps/dashboard/test/behavior/renderer.test.ts) · `Chromium renderer behavior: conversation-window` | 展开思考内容后，任务结束不能把阅读位置拉走。保持原来的误差容限。 | [#365](https://github.com/LXE123/LXE_AGENT/pull/365) |
| [file-applications-windows.test.ts](../../apps/desktop/test/file-applications-windows.test.ts) · `queries and invokes a registered Windows handler` | 保留真实系统关联、两种打开方式和应用失效后的拒绝行为。 | [#313](https://github.com/LXE123/LXE_AGENT/pull/313) · [#366 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/50512286934/job/155859026597) |
| [account-public-electron.test.ts](../../apps/desktop/test/account-public-electron.test.ts) · `Electron 44 rejects Chromium business` | Electron 的 Chromium 请求受限时，应用的原生账号接口仍需工作。 | [#293](https://github.com/LXE123/LXE_AGENT/pull/293) |
| [managed-mcps.test.ts](../../apps/agent-cli/test/managed-mcps.test.ts) · `invalid servers field preserves` | 其他 MCP 服务器配置损坏时，仍读得到托管开关和真实配置错误。 | [90f00ff7](https://github.com/LXE123/LXE_AGENT/commit/90f00ff7ebcfd99e3273a6a8bb9fd06d629ae58c) |
| [host-mcp.test.ts](../../packages/foundation/desktop-protocol/test/host-mcp.test.ts) · `a newer open replaces` | 关闭通知丢失后，新通道要能接管，并忽略旧通道迟到的消息。 | [#323](https://github.com/LXE123/LXE_AGENT/pull/323) |
| [mcp-shared-pool.test.ts](../../packages/agent/runtime/test/tooling/mcp-shared-pool.test.ts) · `idle shared host sessions rejoin` | 共享连接漏收停用和启用通知后，空闲会话只重连一次。 | [#323](https://github.com/LXE123/LXE_AGENT/pull/323) |
| [mcp-shared-pool.test.ts](../../packages/agent/runtime/test/tooling/mcp-shared-pool.test.ts) · `idle shared stdio sessions rejoin` | 共享连接漏收停用和启用通知后，空闲会话只重连一次。 | [#323](https://github.com/LXE123/LXE_AGENT/pull/323) |
| [mcp-shared-pool.test.ts](../../packages/agent/runtime/test/tooling/mcp-shared-pool.test.ts) · `idle shared streamable-http sessions rejoin` | 共享连接漏收停用和启用通知后，空闲会话只重连一次。 | [#323](https://github.com/LXE123/LXE_AGENT/pull/323) |
| [browser-emulation.test.ts](../../apps/desktop/test/browser-emulation.test.ts) · `a queued turn reset` | 窗口调整失败时，排队的重置仍须恢复用户手动设置的尺寸。 | [#358](https://github.com/LXE123/LXE_AGENT/pull/358) |
| [display-controller.test.ts](../../apps/dashboard/test/features/sessions/display-controller.test.ts) · `two distinct steering inputs` | 内容相同的两条追问也要各自保留。 | [#343](https://github.com/LXE123/LXE_AGENT/pull/343) |
| [display-controller.test.ts](../../apps/dashboard/test/features/sessions/display-controller.test.ts) · `an unread steering input requeued` | 追问转为下一轮任务时，待发送气泡要跟随它移动。 | [#343](https://github.com/LXE123/LXE_AGENT/pull/343) |
| [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) · `test_exclusive_copy_preserves_existing_target` | 独占复制不可覆盖同名文件。 | [8aefd3bb](https://github.com/LXE123/LXE_AGENT/commit/8aefd3bbd8d131993f3193ca3acdd28b20769816) |
| [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) · `test_failed_exclusive_copy_removes_partial_target_and_temp` | 独占复制失败后不留下半份成品和临时文件。 | [8aefd3bb](https://github.com/LXE123/LXE_AGENT/commit/8aefd3bbd8d131993f3193ca3acdd28b20769816) |
| [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) · `test_reader_value_error_displays_workbook_path` | 普通盘符与网络共享路径都必须能定位到失败的工作簿。 | [#315](https://github.com/LXE123/LXE_AGENT/pull/315) |
| [test_filesystem_paths.py](../../python/lxeskill_cli/tests/infra/test_filesystem_paths.py) · `test_grouped_native_path_error_with_cyclic_cause` | 异常链成环时，转换文件名不能无限递归。 | [#315](https://github.com/LXE123/LXE_AGENT/pull/315) |
| [test_login.py](../../python/lxeskill_cli/tests/shangman/test_login.py) · `test_prepare_writes_private_png_without_hard_links` | 无法创建硬链接时，登录图片仍须以私有权限落盘。 | [8aefd3bb](https://github.com/LXE123/LXE_AGENT/commit/8aefd3bbd8d131993f3193ca3acdd28b20769816) |
| [test_brazil_export.py](../../python/lxeskill_cli/tests/mabang/test_brazil_export.py) · `test_invalid_inventory_token_stops_before_export` | 令牌缺失或无效时必须在下载巴西仓库存前终止。 | [#393](https://github.com/LXE123/LXE_AGENT/pull/393) |
| [node-cloud-fetch.test.ts](../../apps/desktop/test/node-cloud-fetch.test.ts) · `Node cloud transport handles SOCKS5` | SOCKS5 下公司请求须经正确的代理，并支持取消。 | [e2e2d253](https://github.com/LXE123/LXE_AGENT/commit/e2e2d253d1ed65fe3b77d1ff4bfc531fe00b85af) |
| [node-cloud-fetch.test.ts](../../apps/desktop/test/node-cloud-fetch.test.ts) · `Node cloud transport handles HTTP(S)` | 改用 Node 网络栈后继续检查代理路由、凭据和取消。 | [9bfee2a9](https://github.com/LXE123/LXE_AGENT/commit/9bfee2a9793ee9aaaef57166552879ad587315ba) |
| [usage-store.test.ts](../../packages/agent/runtime/test/state/usage-store.test.ts) · `advances the export cursor` | 只推进已收到确认的上传进度，并隔离账号。 | [9bfee2a9](https://github.com/LXE123/LXE_AGENT/commit/9bfee2a9793ee9aaaef57166552879ad587315ba) |
| [usage-store.test.ts](../../packages/agent/runtime/test/state/usage-store.test.ts) · `backfills sequences and session-derived` | 历史上传位置能够迁移，新账号不能继承它。 | [9bfee2a9](https://github.com/LXE123/LXE_AGENT/commit/9bfee2a9793ee9aaaef57166552879ad587315ba) |

### 实际拦截过的界面规范问题 · 8 项

| 测试文件及用例定位词 | 保护的行为 | 记录 |
| --- | --- | --- |
| [radius-scale.test.ts](../../apps/dashboard/test/radius-scale.test.ts) · `dashboard CSS takes corner radii from the radius scale` | 物流页圆角必须使用设计变量，不能各自写入任意像素值。 | [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) · [#91 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47972830278/job/147162900265) |
| [icon-scale.test.ts](../../apps/dashboard/test/icon-scale.test.ts) · `TSX icon sizes and SVG dimensions use the scale` | 图标尺寸使用约定值，能发现原来写死的 17 像素图标。 | [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) · [#91 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47972830278/job/147162900265) |
| [color-palette.test.ts](../../apps/dashboard/test/color-palette.test.ts) · `dashboard CSS takes colors from the palette` | 主题切换时，物流日历需要使用调色板中的颜色。 | [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) · [#91 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47972830278/job/147162900265) |
| [color-palette.test.ts](../../apps/dashboard/test/color-palette.test.ts) · `every custom property read without a fallback is defined` | 物流页三处使用了未定义且缺少回退值的 --surface-muted。 | [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) · [#91 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47972830278/job/147162900265) |
| [type-scale.test.ts](../../apps/dashboard/test/type-scale.test.ts) · `dashboard CSS takes font sizes and line heights from the type scale` | 物流页字号和行高必须来自统一样式。 | [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) · [#91 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47972830278/job/147162900265) |
| [font-weight-scale.test.ts](../../apps/dashboard/test/font-weight-scale.test.ts) · `dashboard CSS takes every font weight from the scale` | 物流与设置页的字重应使用约定的字重变量。 | [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) · [#91 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47972830278/job/147162900265) |
| [spacing-scale.test.ts](../../apps/dashboard/test/spacing-scale.test.ts) · `dashboard CSS takes padding, margin and gap from the spacing scale` | 物流页面的间距要使用约定的间距变量。 | [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) · [#91 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47972830278/job/147162900265) |
| [focus-usage.test.ts](../../apps/dashboard/test/focus-usage.test.ts) · `dashboard focus indicators use the focus tokens and a forced-colors outline` | 物流日历需要使用统一的焦点样式并兼容强制颜色模式。 | [5ec7b7fa](https://github.com/LXE123/LXE_AGENT/commit/5ec7b7fa81c6367b39fb3c21a5fb21ae620215a5) · [#91 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/47972830278/job/147162900265) |

### 保留并继续排查 · 3 项

| 测试文件及用例定位词 | 保护的行为 | 记录 |
| --- | --- | --- |
| [data-migration-idle.test.ts](../../scripts/data-migration-idle.test.ts) · `migration probe rejects old writers` | 旧进程尚在时一次探测意外放行，保留双向判定和实际 PID 检查。 | [#368](https://github.com/LXE123/LXE_AGENT/pull/368) · [#368 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/50660206681/job/156321073277) |
| [browser-mcp.test.ts](../../apps/desktop/test/browser-mcp.test.ts) · `real sidebar WebContentsViews support fourteen` | 浏览器初始请求 /early 的完成事件曾缺失，需要继续验证事件完整性。 | [#394](https://github.com/LXE123/LXE_AGENT/pull/394) · [#394 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/51712331987/job/159859191766) |
| [test_office_execution.py](../../python/lxeskill_cli/tests/infra/test_office_execution.py) · `test_cancelling_supervisor_cleans_its_private_session` | 收到取消信号后，Office 监管进程曾未在 5 秒内退出。本地全量也遇到一次。保留原有退出码和子进程停止检查。 | [#298](https://github.com/LXE123/LXE_AGENT/pull/298) · [#298 作业](https://github.com/LXE123/LXE_AGENT/actions/runs/48249734410/job/148116861325) |
