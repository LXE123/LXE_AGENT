export const appZh = {
  language: {
    label: "语言",
    zh: "中文",
    en: "EN"
  },
  app: {
    eyebrow: "本地智能工作台",
    title: "LXE Agent",
    subtitle: "查看会话、Agent 能力与运行活动。",
    apiOnline: "API 在线",
    apiOffline: "API 离线"
  },
  nav: {
    sessions: "会话",
    sessionsWaiting: (label: string, count: number) => `${label}，${count} 个会话等你处理`,
    workbench: "工作台",
    automations: "定时任务",
    capabilities: "能力",
    activity: "活动",
    models: "模型",
    tools: "工具",
    skills: "技能",
    connections: "MCP 服务",
    usage: "统计",
    aria: "Dashboard 区域"
  },
  sidebar: {
    collapse: "收起侧边栏",
    expand: "展开侧边栏",
    resize: "调整侧边栏宽度",
    statusAndSettings: "设置"
  },
  common: {
    locale: "zh-CN",
    choose: "请选择",
    labeledValue: (label: string, value: string) => `${label}：${value}`,
    loading: "加载中…",
    retry: "重试",
    updating: "正在更新…",
    copied: "已复制",
    unknown: "unknown",
    unnamedSession: "未命名会话",
    previous: "上一页",
    next: "下一页",
    pageIndex: (current: string, total: string) => `第 ${current} / ${total} 页`,
    errorPrefix: (label: string, message: string) => `${label}：${message}`,
    countItems: (count: string, unit: string) => `${count} ${unit}`,
    yes: "是",
    no: "否",
    none: "无",
    notSupported: "不支持",
    fallbackTool: "工具",
    block: "块",
    dismissNotice: "关闭提示",
    optional: "选填"
  },
  role: {
    user: "user",
    assistant: "assistant",
    tool: "tool",
    system: "system",
    unknown: "unknown"
  },
  errors: {
    dashboardLoad: "Dashboard 数据加载中...",
    api: "API 错误"
  },
  fatal: {
    title: "界面未能正常显示",
    description: "请重新加载界面。如果问题持续出现，请查看终端或应用日志。",
    reload: "重新加载"
  },
  welcome: {
    greeting: (name: string) => `${name}，接下来做点什么？`,
    greetingAnonymous: "接下来做点什么？"
  },
  updates: {title:"应用更新",update:"更新",download:"下载更新",check:"检查更新",downloading:"正在下载",verifying:"正在校验更新",installing:"正在准备重启",checking:"检查中…",noUpdate:"暂无更新",paused:"更新已暂停",details:"更新失败 · 查看详情",failed:"更新失败",retry:"重试",close:"关闭",later:"稍后",restart:"重启更新",confirm:"将关闭并重新启动 LXE。若有任务或终端正在运行，将在安装前询问是否停止。"},
  datePicker: {
    previous: "上个月", next: "下个月", choose: "选择日期", placeholder: "请选择", clear: "清除日期",
    week: ["一", "二", "三", "四", "五", "六", "日"],
    month: (year: number, month: number) => `${year} 年 ${month} 月`,
    day: (year: number, month: number, day: number) => `${year}年${month}月${day}日`,
  },
  mermaid: {
    renderError: (message: string) => `Mermaid 渲染错误：${message}`,
    rendering: "正在渲染 Mermaid 图..."
  },
};

export const appEn: typeof appZh = {
  language: {
    label: "Language",
    zh: "中文",
    en: "EN"
  },
  app: {
    eyebrow: "Local Agent Workspace",
    title: "LXE Agent",
    subtitle: "Sessions, agent capabilities, and activity from the running gateway.",
    apiOnline: "API online",
    apiOffline: "API offline"
  },
  nav: {
    sessions: "Sessions",
    sessionsWaiting: (label: string, count: number) => `${label}, ${count} waiting for you`,
    workbench: "Workbench",
    automations: "Automations",
    capabilities: "Capabilities",
    activity: "Activity",
    models: "Models",
    tools: "Tools",
    skills: "Skills",
    connections: "MCP services",
    usage: "Stats",
    aria: "Dashboard sections"
  },
  sidebar: {
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
    resize: "Resize sidebar",
    statusAndSettings: "Settings"
  },
  common: {
    locale: "en-US",
    choose: "Choose…",
    labeledValue: (label, value) => `${label}: ${value}`,
    loading: "Loading…",
    retry: "Retry",
    updating: "Updating…",
    copied: "Copied",
    unknown: "unknown",
    unnamedSession: "Untitled session",
    previous: "Previous",
    next: "Next",
    pageIndex: (current: string, total: string) => `Page ${current} / ${total}`,
    errorPrefix: (label: string, message: string) => `${label}: ${message}`,
    countItems: (count: string, unit: string) => `${count} ${unit}`,
    yes: "yes",
    no: "no",
    none: "none",
    notSupported: "not supported",
    fallbackTool: "tool",
    block: "block",
    dismissNotice: "Dismiss notice",
    optional: "Optional"
  },
  role: {
    user: "user",
    assistant: "assistant",
    tool: "tool",
    system: "system",
    unknown: "unknown"
  },
  errors: {
    dashboardLoad: "Loading dashboard data...",
    api: "API error"
  },
  fatal: {
    title: "The interface couldn’t be displayed",
    description: "Reload to try again. If the problem persists, check the terminal or app logs.",
    reload: "Reload"
  },
  welcome: {
    greeting: (name: string) => `What's next, ${name}?`,
    greetingAnonymous: "What's next?"
  },
  updates: {title:"App update",update:"Update",download:"Download update",check:"Check for updates",downloading:"Downloading",verifying:"Verifying update",installing:"Preparing restart",checking:"Checking…",noUpdate:"No updates available",paused:"Updates paused",details:"Update failed · Details",failed:"Update failed",retry:"Retry",close:"Close",later:"Later",restart:"Restart and update",confirm:"LXE will close and restart. You will be asked to stop any active tasks or terminals before installing."},
  datePicker: {
    previous: "Previous month", next: "Next month", choose: "Choose a date", placeholder: "Choose…", clear: "Clear date",
    week: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
    month: (year, month) => `${year}-${String(month).padStart(2, "0")}`,
    day: (year, month, day) => [String(year).padStart(4, "0"), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-"),
  },
  mermaid: {
    renderError: (message: string) => `Mermaid render error: ${message}`,
    rendering: "Rendering Mermaid diagram..."
  },
};
