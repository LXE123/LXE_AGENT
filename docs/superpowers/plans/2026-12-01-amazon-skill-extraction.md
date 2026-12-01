# Amazon 备货拆包计划

**目标** 把取数、解析、销量、计算和参数方案做成一个团队 Skill ZIP。LXE 通过 exec 和受管 Python 执行已安装脚本。

1. 将 Amazon 代码、模板、契约和参考放到 skill-packages/amazon-replenishment。沿用公共认证、马帮 FBA 适配、Office、文件位置和桌面旺季设置。
2. 提供显式包命令入口，复用原有参数、权限和结果协议。从宿主撤下四个预置技能与七个业务命令。
3. 用实际 ZIP 在隔离环境调用 TeamSkillInstaller。核对包入口、权限与导出，使用同批输入执行 V1/V2 后复读文件。

4. 把只验证 Amazon 业务的测试和样例移到包的源码目录。宿主继续验证公共命令入口、团队安装器和桌面旺季设置。生产 ZIP 只包含入口、脚本、模板和参考。

## 交接记录

- Amazon 独立测试入口为 `bun run test:amazon-skill`。迁移后在 macOS 用 Office Kit 实跑，688 项通过，1 项 Windows 文件共享用例跳过。
- 宿主 CLI、公共包入口、巴西导出和旺季设置定向检查共 257 项通过。宿主测试目录不再导入 Amazon 备货包。
- 已逐文件确认交付 ZIP 与包内运行文件一致。ZIP 仍为 122,850 字节，测试、样例和维护说明不在 ZIP 内。
