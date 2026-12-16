# 主导航图标与动效

主导航依次为主页、定时任务、能力、活动和团队技能目录。主页默认打开对话。对话和工作台是 [HomeLayout](../../../apps/dashboard/src/HomeLayout.tsx) 下的同级页面，共用工作区列表。两者在[导航定义](../../../apps/dashboard/src/shared/navigation.ts)中保留各自的历史记录标识，前进、后退可以直接恢复工作台的子页面。

主导航的五个入口始终保持原位。打开对话或工作台时，主导航选中“主页”。工作台入口只在主页侧栏的“新对话”下方，随侧栏一起收起，悬停临时展开时也可以使用。进入工作台后，侧栏选中“工作台”。离开主页时，应用会保留列表滚动位置和侧栏开合偏好。

六个图标在 [navigation-icons.tsx](../../../apps/dashboard/src/shared/navigation-icons.tsx) 中统一绘制，使用 24 单位画布、22px 显示尺寸、1.65 单位圆角笔画。工作台是带提手的工具箱，能力使用三块组合模块，定时任务只保留圆环与指针，去掉叠层、装饰点与内部填色。它们属于 LXE 定制图形，不是 CDS 提供的图标资源。

颜色与顶部标题栏共用 [应用外框主题](../../../apps/dashboard/src/shared/app-chrome.css)，背景、图标、悬停、选中和键盘焦点使用 CDS 用途变量；配色和作用域见 [LXE 适配说明](lxe-adaptation.md#实现入口)。按钮点击区域仍为 40px，不跟随图形缩放；读屏名称来自按钮，SVG 为装饰，不单独获取焦点。

动效仅回应交互：悬停或键盘聚焦时，回复线轻移、工具箱提手轻抬、时针轻拨、能力模块轻转或活动柱线轻缩，260–320ms 后停止。进入选中态时图形有 180ms 的轻微缩放。没有定时器、循环动画或新增动画依赖；时钟动效不代表后台任务正在执行。关闭「动态效果」时，图标动画与导航过渡一起停止，选中和焦点反馈仍然保留。

## 验证

从仓库根运行：

```sh
bun test apps/dashboard/test/behavior/renderer.test.ts --test-name-pattern 'navigation-rail|dashboard-pages|sidebar|windows-titlebar'
bun run --cwd apps/dashboard typecheck
bun run dashboard:build
```

可选设置 `LXE_NAVIGATION_CAPTURE_DIR` 为输出目录，导航测试会额外保存页面、悬停、键盘焦点和 390px 窄屏截图，以及实际动画时长和播放次数。未设置时不生成文件。

2026-10-23，macOS 与 Windows 实机均通过导航专项的 8 个场景：亮暗主题下的顺序与可访问名称、有限动画与选中状态、键盘与窄屏、减少动态效果。macOS 同时通过 Dashboard 页面、侧栏回归（合计 3 个 Renderer 测试），Windows 加上标题栏（合计 4 个）。两平台 Dashboard 类型检查和生产构建通过。

截图与记录：[macOS 亮色](showcase/navigation-rail/macos/page-light.png)、[暗色](showcase/navigation-rail/macos/page-dark.png)、[动画记录](showcase/navigation-rail/macos/motion.json)；[Windows 亮色](showcase/navigation-rail/windows/page-light.png)、[暗色](showcase/navigation-rail/windows/page-dark.png)、[动画记录](showcase/navigation-rail/windows/motion.json)。同目录保存焦点、悬停和窄屏截图。

测试在完整生产桌面布局中操作真实 Electron 控件，接口使用 fixture；不是安装包验收，也不覆盖读屏软件、触屏或真实业务任务。本次没有修改调度和存储逻辑。
