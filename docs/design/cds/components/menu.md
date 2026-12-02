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

多行共用一个菜单时，在点击行按钮时保存该按钮与当前行，传入 `anchor`。需要单选时，用 `MenuLabel` 写组名，`MenuItemRadio` 的 `checked` 控制右侧对勾，`detail` 放简短说明。

```tsx
{rowMenu && <Menu open anchor={rowMenu.button} placement="bottom-end"
  onOpenChange={() => setRowMenu(null)} label="会话操作">
  <MenuItem onSelect={() => rename(rowMenu.session)}>重命名</MenuItem>
</Menu>}
```

任意内容用 `Popover`。把锚点和浮层留在同一个对话框内，浏览器会让浮层显示在最上方。

```tsx
<Popover open={open} onOpenChange={setOpen} anchor={button} placement="top-start">
  <p>{description}</p>
</Popover>
```

位置默认是 `bottom-start`。用 `top` 或 `bottom` 选择上方或下方，用 `start` 或 `end` 对齐起边或末边，空间不足时自动翻转。颜色、圆角、间距、图标和字号由共享组件提供，功能样式只调整菜单宽度。

在触发按钮上按 ↓ 打开并聚焦第一项，按 ↑ 从最后一项开始。菜单内用 ↑↓ 循环移动，跳过隐藏和禁用项。Home / End 到首尾，Enter 执行，Tab 关闭并继续移动焦点。点外部或按 Escape 关闭。菜单在对话框里时，第一次 Escape 关闭菜单，第二次关闭对话框。

模型、思考力度和权限模式的选择菜单、运行时状态浮层和自动化选择器在第二阶段迁移。
