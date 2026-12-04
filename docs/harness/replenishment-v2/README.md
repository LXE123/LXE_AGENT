# Amazon V2 旺季设置

Amazon 备货通过团队技能库安装 `amazon-replenishment`，V1/V2 的命令、取数和计算说明随包提供。桌面继续通过 `lxeskill replenish v2 settings` 读写已保存的旺季设置。

## 设置归属

V2 尚未发布，按首次发布设计：配置只存一份 `skill-data/amazon-replenishment-v2/parameters.json`，由 lxeskillCLI 在自己的数据目录下管理，内容为 `peak_boost_enabled` 和 `peak_boost_days`。

初次使用关闭，天数为空；开启时必须提供 0～120 的整数天数。公式辅助函数同样默认关闭，开启缺天数会报错。

本轮明确关闭时不加成；本轮开启或单独指定天数时启用，天数优先取本轮值，否则使用保存值；本轮未指定时沿用页面设置。聊天覆盖只作用于本轮，运行使用启动时读取的设置快照。备注规则及 120 天上限继续生效。

读写共用进程间锁。保存先校验，再写同目录临时文件、flush/fsync，最后原子替换。配置损坏和 I/O 失败报告实际错误。开发期间的中间格式、目录、版本标记和双文件恢复方案不构成迁移契约。

## 验证

从仓库根目录运行：

```sh
uv run --frozen pytest python/lxeskill_cli/tests/mabang/test_replenishment_v2_settings.py
bun test apps/desktop/test/amazon-v2-settings.test.ts
```

工作簿和公式的测试在 Amazon 技能包的独立源码里维护。
