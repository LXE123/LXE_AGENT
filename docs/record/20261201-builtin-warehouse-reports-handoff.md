# 内置海外仓报表合并试做

合入 PR #245 后，越南报表导出使用 `overseas-warehouse-reports`，越南备货由另行安装的 `six-country-replenishment` 承接。下文记录合并前的试做和验证。

独立分支 `codex/lxe-builtin-warehouse-reports` 从主线 `090ecff9` 开始。把雅仓、上马、马帮 TMS、马帮巴西海外仓、原菲律宾合并报表、雅仓与上马登录的内置入口收进 `overseas-warehouse-reports`。单来源导出与登录继续使用主线原有命令和实现。

菲律宾 `philippines reports export` 和新增的越南 `vietnam reports export` 共享现有自动取数、续跑、校验和成对发布流程。菲律宾固定 PH8805 与 PH1，越南固定 VN8806 与 VN1。两国各有产物目录和续跑记录。旧越南备货仍调用雅仓原有导出命令。六国分支、原退役分支和 Harness 无改动。

用空的用户 Skill 目录启动 SkillCatalog，内置 Skill 可识别 11 条命令，无冲突。CLI doctor 通过，离线构建的 Python 包包含两国报表命令和原有取数模块。857 项定向测试通过。两国正式命令分别使用离线 ERP 响应生成两份样例 Excel，并复读销量和库存加总。真实 ERP 账号与未发布桌面安装器未验证。

本地评审前复跑 142 项报表和 CLI 定向用例，全部通过。旧越南备货指引仅更新报表 Skill 名称，继续使用原来的取数命令。
