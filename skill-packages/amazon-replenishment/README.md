# Amazon 备货包维护

在仓库根目录运行 `bun run test:amazon-skill`，测试取数、三份输入校验、V1/V2 和参数方案。验证 V2 的 Office 重算时，设置 `LXE_OFFICE_NODE` 和 `LXE_OFFICE_CLI`。缺少 Office 运行环境会跳过工作簿重算测试。

从本目录创建新的 `amazon-replenishment.zip`，只打入 `SKILL.md`、`references/` 和 `scripts/`：

```sh
zip -rq /绝对路径/amazon-replenishment.zip SKILL.md references scripts -x '*/__pycache__/*' '*.pyc' '*/.DS_Store'
```

安装需使用同时支持包命令入口、已撤下旧 Amazon 预置技能的 LXE。测试及样例保存在 `tests/`，随源码维护。
