export const desktopIntegrationsZh = {
  integrationNames: {
    ziniao: "紫鸟",
    mabang: "马帮",
    shangman: "上马",
    mabangTms: "马帮 TMS",
    yacang: "雅仓",
    feishu: "飞书"
  },
  erpConfiguredCount: (count: number, total: number) => `已配置 ${count}/${total}`,
  clearIntegration: "清除配置并停用",
  base: {
    badge: "云端优先",
    description: "公司云端模型默认启用；如需自带密钥，可在此保存本地模型 Key。",
    localCredentials: "本地模型密钥",
    localCredentialsDescription: "聊天、生图和视频工具使用各自供应商的 Key。",
    bailianWorkspaceId: "业务空间 ID（北京）",
    provider: "本地模型服务",
    apiKey: "API Key",
    apiKeyPlaceholder: "输入新的 API Key",
    configured: "已配置",
    notConfigured: "未配置",
    saveLocalKey: "保存本地 Key",
    savingLocalKey: "正在保存…",
    deleteLocalKey: "删除",
    savedLocalKey: (label: string) => `已保存 ${label} 本地 Key`,
    deletedLocalKey: (label: string) => `已删除 ${label} 本地 Key`,
    plaintextWarning: "本地 Key 不做应用层加密，仅依靠当前用户的文件系统权限保护。",
    localAuthPath: "保存位置",
    workspace: "新会话默认工作区",
    selectFolder: "选择文件夹"
  },
  ziniao: {
    description: "使用紫鸟自动化时，请填写公司名、账号和密码，并选择紫鸟 APP。驱动会在首次使用时自动下载。",
    company: "公司名",
    account: "账号",
    accountPlaceholder: "紫鸟账号",
    password: "密码",
    passwordPlaceholder: "紫鸟密码",
    appVersion: "APP 版本",
    appPath: "紫鸟 APP 文件地址",
    appPathPlaceholderMac: "/Applications/ziniao.app",
    appPathPlaceholderWindows: "点击自动检测，或选择紫鸟的 .exe 文件",
    detectApp: "自动检测",
    detectedApp: (path: string, version: string) => `检测到紫鸟：${path}（${version}）`,
    useApp: "使用",
    notDetected: "未检测到紫鸟，请点右侧的文件夹按钮手动选择。",
    selectApp: "选择紫鸟 APP",
    advanced: "高级",
    webdriverPath: "浏览器驱动安装目录",
    selectWebdriver: "选择驱动目录"
  },
  mabangTms: { description: "配置马帮 TMS数据导出。密码加密保存，每次任务自动登录。", account: "账号", password: "马帮 TMS密码" },
  yacang: {
    description: "配置雅仓数据导出。密码加密保存，每次任务自动登录。",
    mobile: "手机号", password: "雅仓密码",
  },
  shangman: {
    description: "配置上马 ERP 登录。验证码由 AI 读取；登录态保存在本机，供后续任务复用。",
    tenantId: "ID", username: "上马账号", password: "上马密码",
  },
  mabang: {
    description: "账号与密码必须成对填写；整组留空即可跳过。",
    account: "马帮账号",
    password: "马帮密码",
    passwordPlaceholder: "输入马帮密码"
  },
  feishu: {
    description: "App ID 与 App Secret 必须成对填写；整组留空即可跳过。",
    appSecret: "App Secret",
    appSecretPlaceholder: "输入 App Secret"
  },
};

export const desktopIntegrationsEn: typeof desktopIntegrationsZh = {
  integrationNames: {
    ziniao: "ZiNiao",
    mabang: "Mabang",
    shangman: "Shangman ERP",
    mabangTms: "Mabang TMS",
    yacang: "Yacang",
    feishu: "Feishu"
  },
  erpConfiguredCount: (count: number, total: number) => `Configured ${count}/${total}`,
  clearIntegration: "Clear configuration and disable",
  base: {
    badge: "Cloud preferred",
    description: "The company cloud model is enabled by default. Save a local BYOK credential here only when needed.",
    localCredentials: "Local model credentials",
    localCredentialsDescription: "Chat, image and video tools use their respective provider keys.",
    bailianWorkspaceId: "Workspace ID (Beijing)",
    provider: "Local model provider",
    apiKey: "API Key",
    apiKeyPlaceholder: "Enter a new API key",
    configured: "Configured",
    notConfigured: "Not configured",
    saveLocalKey: "Save local key",
    savingLocalKey: "Saving…",
    deleteLocalKey: "Delete",
    savedLocalKey: (label: string) => `Saved the local ${label} key`,
    deletedLocalKey: (label: string) => `Deleted the local ${label} key`,
    plaintextWarning: "Local keys are not encrypted by the app and rely on this user's filesystem permissions.",
    localAuthPath: "Stored at",
    workspace: "Default workspace for new sessions",
    selectFolder: "Choose folder"
  },
  ziniao: {
    description: "To use ZiNiao automation, enter your company name, account and password, then choose the app. The driver downloads automatically on first use.",
    company: "Company name",
    account: "Account",
    accountPlaceholder: "ZiNiao account",
    password: "Password",
    passwordPlaceholder: "ZiNiao password",
    appVersion: "App version",
    appPath: "ZiNiao app file path",
    appPathPlaceholderMac: "/Applications/ziniao.app",
    appPathPlaceholderWindows: "Click Auto-detect or choose the ZiNiao .exe file",
    detectApp: "Auto-detect",
    detectedApp: (path: string, version: string) => `ZiNiao detected: ${path} (${version})`,
    useApp: "Use",
    notDetected: "ZiNiao was not detected. Click the folder button on the right to choose it manually.",
    selectApp: "Choose the ZiNiao app",
    advanced: "Advanced",
    webdriverPath: "Browser driver install directory",
    selectWebdriver: "Choose the driver directory"
  },
  mabangTms: { description: "Configure Mabang TMS exports. Passwords are stored encrypted; each task signs in automatically.", account: "Account", password: "Mabang TMS password" },
  yacang: {
    description: "Configure Yacang exports. Passwords are stored encrypted; each task signs in automatically.",
    mobile: "Mobile", password: "Yacang password",
  },
  shangman: {
    description: "Configure Shangman ERP login. AI reads the captcha; login state is saved locally for later tasks.",
    tenantId: "Tenant ID", username: "Shangman ERP account", password: "Shangman ERP password",
  },
  mabang: {
    description: "Account and password must be filled in together; leave the whole group blank to skip.",
    account: "Mabang account",
    password: "Mabang password",
    passwordPlaceholder: "Enter the Mabang password"
  },
  feishu: {
    description: "App ID and App Secret must be filled in together; leave the whole group blank to skip.",
    appSecret: "App Secret",
    appSecretPlaceholder: "Enter the App Secret"
  },
};
