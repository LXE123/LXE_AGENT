export const workspacesZh = {
  workspaces: {
    delete: "删除工作区",
    deletePrompt: (name: string) => "将把“" + name + "”从工作区列表中移除。",
    deleteNote: "文件夹与会话记录会保留，其会话将显示在“未分组”下。",
    deleting: "正在删除工作区…",
    ungrouped: "未分组",
    required: "请先选择工作区。",
    notFound: "工作区不存在。",

    title: "工作区", defaultName: "默认工作区", choose: "选择工作区", addFolder: "添加文件夹…", open: "打开文件夹",
    newIn: (name: string) => `在“${name}”中新建对话`,
    loadMore: "加载更多对话", retry: "重试", empty: "暂无对话",
    defaultBadge: "默认", actions: "工作区操作", rename: "重命名工作区", name: "显示名称",
    nameHelp: "留空恢复自动名称，不会修改文件夹路径。", save: "保存", saving: "正在保存…", cancel: "取消",
  },
  workspaceOpen: { openIn: (name: string) => `用 ${name} 打开工作区`, openWith: "打开方式", more: "选择应用打开工作区", explorer: "文件资源管理器", system: "系统文件管理器", terminal: "终端" },
  filePreview: { fileMissing: "文件不存在", missingSource: "源文件不存在", missingDescription: "文件不存在，可能已被移动或删除", denied: "没有权限读取此文件", invalidFile: "无法访问此文件引用", appsFailed: "无法获取应用列表", previewFailed: "文件预览失败", readFailed: "文件读取失败", openFailed: "打开文件失败", revealFailed: "文件定位失败", recheck: "重新检查", errorDetails: "错误详情", copyError: "复制错误详情",  zoom: "缩放", zoomIn: "放大", zoomOut: "缩小", fitImage: "适应窗口", imageMore: "更多图片操作", html: "网页预览", htmlSource: "源码", rendered: "渲染", plain: "纯文本", code: "代码", imageView: "图片", tableView: "表格", view: "查看方式", copyLoaded: "复制已加载内容", copied: "已复制", workspaceOpen: "在系统文件管理器中打开", rotate: "旋转页面", page: "页", files: "工作区文件", openTabs: "已打开的文件和工具", toggle: "工具侧栏", close: "关闭", expand: "展开", collapse: "还原", refresh: "刷新", loading: "正在准备预览…", retry: "重试", unsupported: "此格式暂不支持预览，请使用系统应用打开。", open: "打开文件", apps: "选择应用打开", reveal: "在文件管理器中显示", defaultApp: "默认", more: "加载更多", fromStart: "从文件开头查看", missingLine: (line: number) => `文件中没有第 ${line} 行。`, wrap: "自动换行", copy: "复制", fit: "适应宽度", history: "发送时的图片", formulas: "显示文件中保存的公式结果，预览不会重新计算。", missing: "部分公式没有保存结果。", omitted: "此预览未显示：", fonts: "缺失字体：", empty: "空文件夹", unavailable: "桌面文件服务不可用", chart: "图表", image: "图片", shape: "形状", conditional: "条件格式", size: "预览超出大小或单元格数量限制", timeout: "表格解析超过 15 秒", encoding: "文本编码无效，请使用 UTF-8 或带 BOM 的 UTF-16", readonly: "只读", source: "查看原文件", nativeError: "系统打开失败", resize: "调整预览宽度" },
  detailModal: {
    tool: "工具",
    skill: "技能",
    close: "关闭",
    inputSchema: "输入结构",
    noParameters: "此工具没有参数。",
    paramOptional: "可选",
    paramRequired: "必填"
  },
};

export const workspacesEn: typeof workspacesZh = {
  workspaces: {
    delete: "Delete workspace",
    deletePrompt: (name: string) => "This removes “" + name + "” from the workspace list.",
    deleteNote: "The folder and session logs will be kept. Its sessions will appear under Ungrouped.",
    deleting: "Deleting workspace…",
    ungrouped: "Ungrouped",
    required: "Select a workspace first.",
    notFound: "Workspace not found.",

    title: "Workspaces", defaultName: "Default workspace", choose: "Choose workspace", addFolder: "Add folder…", open: "Open folder",
    newIn: (name: string) => `New chat in “${name}”`,
    loadMore: "Load more chats", retry: "Retry", empty: "No conversations yet",
    defaultBadge: "Default", actions: "Workspace actions", rename: "Rename workspace", name: "Display name",
    nameHelp: "Leave empty to restore the automatic name. The folder path stays the same.", save: "Save", saving: "Saving…", cancel: "Cancel",
  },
  workspaceOpen: { openIn: (name: string) => `Open workspace in ${name}`, openWith: "Open in", more: "Choose workspace application", explorer: "File Explorer", system: "System file manager", terminal: "Terminal" },
  filePreview: { fileMissing: "File not found", missingSource: "Source file not found", missingDescription: "File not found. It may have been moved or deleted.", denied: "You do not have permission to read this file", invalidFile: "This file reference cannot be accessed", appsFailed: "Unable to get applications", previewFailed: "File preview failed", readFailed: "Unable to read file", openFailed: "Unable to open file", revealFailed: "Unable to reveal file", recheck: "Check again", errorDetails: "Error details", copyError: "Copy error details",  zoom: "Zoom", zoomIn: "Zoom in", zoomOut: "Zoom out", fitImage: "Fit to window", imageMore: "More image actions", html: "Web preview", htmlSource: "Source", rendered: "Rendered", plain: "Plain text", code: "Code", imageView: "Image", tableView: "Table", view: "View as", copyLoaded: "Copy loaded content", copied: "Copied", workspaceOpen: "Open workspace in file manager", rotate: "Rotate pages", page: "Page", files: "Workspace files", openTabs: "Open files and tools", toggle: "Tools sidebar", close: "Close", expand: "Expand", collapse: "Restore", refresh: "Refresh", loading: "Preparing preview…", retry: "Retry", unsupported: "Preview is unavailable for this format. Open it in a system application.", open: "Open file", apps: "Open with application", reveal: "Show in file manager", defaultApp: "Default", more: "Load more", fromStart: "Read from beginning", missingLine: (line: number) => `The file has no line ${line}.`, wrap: "Wrap lines", copy: "Copy", fit: "Fit width", history: "Image as sent", formulas: "Showing saved formula results. Preview does not recalculate.", missing: "Some formulas have no saved result.", omitted: "Not displayed in this preview: ", fonts: "Missing fonts: ", empty: "Empty folder", unavailable: "Desktop file service is unavailable", chart: "Charts", image: "Images", shape: "Shapes", conditional: "Conditional formatting", size: "Preview exceeds the file or cell limit", timeout: "Spreadsheet parsing exceeded 15 seconds", encoding: "Invalid text encoding; use UTF-8 or BOM-marked UTF-16", readonly: "Read only", source: "Open source", nativeError: "System open failed", resize: "Resize preview" },
  detailModal: {
    tool: "Tool",
    skill: "Skill",
    close: "Close",
    inputSchema: "Input schema",
    noParameters: "This tool has no parameters.",
    paramOptional: "Optional",
    paramRequired: "Required"
  },
};
