# 菜单与浮层

| 用户要做什么 | 用哪个组件 |
| --- | --- |
| 从一组操作中选一项，或切换菜单里的单选项 | `Menu` |
| 展开与按钮相关的说明或自定义内容 | `Popover` |
| 填写表单或确认删除，处理完再回到页面 | `Dialog` |

把触发按钮和菜单放在一起。菜单项可用 `icon`、`disabled` 和 `tone="danger"`，分组之间放 `MenuSeparator`。选中后，菜单先关闭并把焦点还给按钮，再调用 `onSelect`。此时可以直接打开确认对话框。

```tsx
const { triggerProps, menuProps } = useMenu({ placement: "bottom-end" });
return <>
  <IconButton {...triggerProps} icon={MoreHorizontal} label="文件操作" />
  <Menu {...menuProps} label="文件操作">
    <MenuItem icon={Pencil} onSelect={rename}>重命名</MenuItem>
    <MenuSeparator />
    <MenuItem icon={Trash2} tone="danger" onSelect={confirmDelete}>删除</MenuItem>
  </Menu>
</>;
```

多行共用一个菜单时，在点击行按钮时保存该按钮与当前行，传入 `anchor`。需要单选时，用 `MenuLabel` 写组名，`MenuItemRadio` 的 `checked` 控制右侧对勾。两种菜单项都支持 `description` 和 `detail`。前者在单行名称下显示可换行的说明，后者在右侧显示短文本或图标。禁用原因可放在 `title` 里。

```tsx
{rowMenu && <Menu open anchor={rowMenu.button} placement="bottom-end"
  onOpenChange={() => setRowMenu(null)} label="会话操作">
  <MenuItem onSelect={() => rename(rowMenu.session)}>重命名</MenuItem>
</Menu>}
```

模型和权限用 `Menu`，选中一项就关闭。上下文用量用 `Popover`，用户展开后可以阅读多行统计。在对话框里使用时，把按钮和浮层放在同一个对话框内。

```tsx
const id = useId();
const [button, setButton] = useState<HTMLButtonElement | null>(null);
const [open, setOpen] = useState(false);
return <>
  <button ref={setButton} type="button" aria-haspopup="dialog" aria-expanded={open}
    aria-controls={id} popoverTarget={id}
    onClick={event => { event.preventDefault(); setOpen(!open); }}>上下文用量</button>
  <Popover id={id} open={open} onOpenChange={setOpen} anchor={button} placement="top-end"
    role="dialog" aria-label="上下文用量">
    <p>已使用 {used} 个 token，共 {total} 个。</p>
  </Popover>
</>;
```

位置默认是 `bottom-start`。用 `top` 或 `bottom` 选择上方或下方，用 `start` 或 `end` 对齐起边或末边，空间不足时自动翻转。颜色、圆角、间距、图标和字号由共享组件提供，功能样式只调整菜单宽度。

菜单和浮层没有外边框，靠 `--surface-popover` 底色和 `--shadow-md` 阴影与下方内容区分。输入框的候选列表、选中文字后的“引用”按钮和展开的引用卡片也沿用这个样式。

在触发按钮上按 ↓ 打开并聚焦第一项，按 ↑ 从最后一项开始。菜单内用 ↑↓ 循环移动，跳过隐藏和禁用项。Home / End 到首尾，Enter 执行，Tab 关闭并继续移动焦点。点外部或按 Escape 关闭。菜单在对话框里时，第一次 Escape 关闭菜单，第二次关闭对话框。

| 组件 | 已使用的界面 |
| --- | --- |
| `Menu` | 会话操作、会话分支、工作区操作、打开工作区、打开文件、添加技能、技能详情、模型选择、权限模式 |
| `Popover` | 思考力度、上下文用量、运行时状态、自动化编辑器里的选项、日期和时间 |
