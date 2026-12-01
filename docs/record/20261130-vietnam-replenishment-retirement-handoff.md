# 旧越南备货退役交接

退役分支为 `codex/vietnam-replenishment-retirement`，基于 `main`。已移除独立越南 Skill、旧 `vietnam replenishment calculate` 与 `settings` 命令、工作台设置页及对应桌面桥接。旧模板槽、参数文件格式、历史产出和越南业务模块均保留。

六国版执行端上线后再交付本退役改动。整合时保留六国 Skill 的 `vietnam replenishment run` 注册、越南实时取数、计算与出表模块，以及从本轮文件复制模板的 `snapshot_template`。退役分支的基线没有六国入口，两个工作区的命令目录有重叠，整合时以六国命令目录为基准，仅删除旧命令注册。飞书技能 ZIP 使用执行端安装的六国版 `lxeskill`。

退役分支上实际调用两个旧命令均返回 `unknown_command`；对照基线，越南与共用备货业务代码无差异。相关 Python 验证 443 项通过、14 项跳过，两组涉及沙箱本地端口限制的云接口测试未纳入复跑。桌面桥接及工作台单测 10 项通过，Dashboard 类型检查通过，Chromium 两组工作台行为测试通过。
