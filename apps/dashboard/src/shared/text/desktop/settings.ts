export const desktopSettingsZh = {
  titlebar: { menu: "应用菜单", application: "应用", edit: "编辑" },
  loading: "正在加载 LXE Agent…",
  preloadUnavailable: "桌面 preload bridge 不可用，LXE Agent 无法在普通浏览器中运行。",
  settingsTitle: "设置",
  closeSettings: "关闭设置",
  menuAria: "设置菜单",
  unsavedChanges: "有未保存修改",
  closeNotice: "关闭提示",
  interfaceLanguage: "界面语言",
  integrationsGroup: "业务集成",
  preferencesGroup: "偏好与账户",
  computerGroup: "这台电脑",
  searchSettings: "搜索设置",
  clearSearch: "清除搜索",
  noSettingsFound: "没有匹配的设置项",
  cancel: "取消",
  listSeparator: "、",
  keepBlankSuffix: "（留空则保持不变）",
  storedPlaceholder: "已安全保存",
  fontSizeStatus: (label: string) => `字体：${label}`,
  sectionTitles: {
    account: "账号与云端",
    erp: "ERP 账号",
    status: "运行状态",
    appearance: "外观",
    cloud: "公司云端",
    base: "模型设置",
    usage: "额度",
    ziniao: "紫鸟自动化",
    logistics: "物流商配置",
    mabang: "马帮",
    shangman: "上马 ERP",
    mabangTms: "马帮 TMS",
    yacang: "雅仓",
    feishu: "飞书",
    logging: "日志与排障"
  },
  sectionStatus: {
    complete: "已完成",
    required: "必填",
    configured: "已配置",
    incomplete: "待补全",
    optional: "可选"
  },
  confirm: {
    diagnosticTitle: "开启排障日志？",
    clearTitle: (label: string) => `清除${label}配置？`,
    deleteKeyTitle: (label: string) => `删除 ${label} 本地 Key？`,
    diagnosticDescription: "排障日志可能包含飞书消息正文、账号标识和页面上下文。仅建议在复现问题时开启，完成后请恢复为标准或关闭。",
    clearDescription: (label: string) => `保存的${label}密码也会被删除，相关集成将立即停用。`,
    deleteKeyDescription: "该 Key 会从本地 auth.json 中删除；如果它正在使用，应用会尝试切回公司云端模型。",
    diagnosticConfirm: "确认开启并保存",
    clearConfirm: "清除并停用",
    deleteKeyConfirm: "删除本地 Key"
  },
  onboarding: {
    eyebrow: "首次启动",
    title: "配置你的 LXE Agent",
    copy: "模型设置完成即可启动，业务集成也可以稍后在设置中补充。",
    footerAccount: "使用飞书登录或连接公司内网，即可同步模型和业务权限。",
    footerAppearance: "外观选择会自动保存在当前设备",
    footerCloud: "连接公司云端后会自动启用公司模型",
    footerBase: "模型设置完成后即可启动",
    applying: "正在应用配置…",
    starting: "正在启动…",
    defer: "稍后设置",
    submit: "保存并启动"
  },
  settings: {
    applying: "正在应用配置…",
    saving: "保存中…",
    submit: "保存设置"
  },
  appearance: {
    description: "让界面适合你的阅读习惯。更改会立即生效。",
    themeHint: "选择浅色、深色，或跟随系统外观。",
    fontSizeHint: "调整界面和对话中的文字大小。",
    fontSizeAria: "字体大小",
    themeAria: "外观主题"
  },
  fontSizeOptions: {
    small: { label: "小", description: "更紧凑" },
    standard: { label: "标准", description: "默认" },
    large: { label: "大", description: "更易阅读" }
  },
  themeOptions: {
    system: { label: "跟随系统", description: "随系统切换" },
    light: { label: "浅色", description: "始终浅色" },
    dark: { label: "深色", description: "始终深色" }
  },
  logging: {
    description: "标准日志适合长期运行，排障日志仅建议在复现问题时开启。",
    profile: "日志档位",
    retention: "保留周期",
    retentionDays: (days: string) => `${days} 天`,
    diagnosticWarning: "排障日志会记录模型通信、紫鸟诊断和飞书原始事件，可能包含消息正文与账号标识。",
    directory: "日志目录",
    openDirectory: "打开目录"
  },
  logProfiles: {
    off: "关闭",
    standard: "标准",
    diagnostic: "排障"
  },
  sinkStates: {
    writing: "写入中",
    disabled: "已关闭",
    missingConfig: "配置缺失",
    failed: "写入失败",
    notStarted: "未启动"
  },
};

export const desktopSettingsEn: typeof desktopSettingsZh = {
  titlebar: { menu: "Application menu", application: "Application", edit: "Edit" },
  loading: "Loading LXE Agent…",
  preloadUnavailable: "The desktop preload bridge is unavailable; LXE Agent cannot run in a regular browser.",
  settingsTitle: "Settings",
  closeSettings: "Close settings",
  menuAria: "Settings menu",
  unsavedChanges: "Unsaved changes",
  closeNotice: "Dismiss notice",
  interfaceLanguage: "Interface language",
  integrationsGroup: "Integrations",
  preferencesGroup: "Preferences & account",
  computerGroup: "This computer",
  searchSettings: "Search settings",
  clearSearch: "Clear search",
  noSettingsFound: "No matching settings",
  cancel: "Cancel",
  listSeparator: ", ",
  keepBlankSuffix: " (leave blank to keep it unchanged)",
  storedPlaceholder: "Saved securely",
  fontSizeStatus: (label: string) => `Font: ${label}`,
  sectionTitles: {
    account: "Account & Cloud",
    erp: "ERP accounts",
    status: "Runtime status",
    appearance: "Appearance",
    cloud: "Company cloud",
    base: "Model settings",
    usage: "Usage",
    ziniao: "ZiNiao automation",
    logistics: "Logistics providers",
    mabang: "Mabang",
    shangman: "Shangman ERP",
    mabangTms: "Mabang TMS",
    yacang: "Yacang",
    feishu: "Feishu",
    logging: "Logs & diagnostics"
  },
  sectionStatus: {
    complete: "Complete",
    required: "Required",
    configured: "Configured",
    incomplete: "Needs completion",
    optional: "Optional"
  },
  confirm: {
    diagnosticTitle: "Enable diagnostic logs?",
    clearTitle: (label: string) => `Clear ${label} settings?`,
    deleteKeyTitle: (label: string) => `Delete the local ${label} key?`,
    diagnosticDescription: "Diagnostic logs may include Feishu message content, account identifiers, and page context. Enable them only while reproducing an issue, then switch back to standard or off.",
    clearDescription: (label: string) => `The saved ${label} password will also be deleted and the integration will stop immediately.`,
    deleteKeyDescription: "The key is removed from the local auth.json file. If it is active, the app will try to fall back to the company cloud model.",
    diagnosticConfirm: "Enable and save",
    clearConfirm: "Clear and disable",
    deleteKeyConfirm: "Delete local key"
  },
  onboarding: {
    eyebrow: "First launch",
    title: "Set up your LXE Agent",
    copy: "Finish the model settings to start; business integrations can be added later in Settings.",
    footerAccount: "Sign in with Feishu or connect to the company network to sync models and permissions.",
    footerAppearance: "Appearance choices are saved automatically on this device",
    footerCloud: "Connecting company cloud automatically enables the company model",
    footerBase: "Finish the model settings to start",
    applying: "Applying configuration…",
    starting: "Starting…",
    defer: "Set up later",
    submit: "Save and start"
  },
  settings: {
    applying: "Applying configuration…",
    saving: "Saving…",
    submit: "Save settings"
  },
  appearance: {
    description: "Make the interface comfortable to read. Changes apply immediately.",
    themeHint: "Choose a light or dark appearance, or follow your system.",
    fontSizeHint: "Adjust text size across the interface and conversations.",
    fontSizeAria: "Font size",
    themeAria: "Appearance theme"
  },
  fontSizeOptions: {
    small: { label: "Small", description: "More compact" },
    standard: { label: "Standard", description: "Default" },
    large: { label: "Large", description: "Easier to read" }
  },
  themeOptions: {
    system: { label: "System", description: "Follow the OS" },
    light: { label: "Light", description: "Always light" },
    dark: { label: "Dark", description: "Always dark" }
  },
  logging: {
    description: "Standard logs suit long-term use; enable diagnostic logs only while reproducing an issue.",
    profile: "Log level",
    retention: "Retention",
    retentionDays: (days: string) => `${days} days`,
    diagnosticWarning: "Diagnostic logs record model traffic, ZiNiao diagnostics, and raw Feishu events, and may include message content and account identifiers.",
    directory: "Log directory",
    openDirectory: "Open directory"
  },
  logProfiles: {
    off: "Off",
    standard: "Standard",
    diagnostic: "Diagnostic"
  },
  sinkStates: {
    writing: "Writing",
    disabled: "Off",
    missingConfig: "Missing config",
    failed: "Write failed",
    notStarted: "Not started"
  },
};
