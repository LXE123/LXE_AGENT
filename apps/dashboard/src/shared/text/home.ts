export const homeZh = {
  home: {
    runtimeStatusAria: "实时运行状态",
    runtimeStatus: "运行状态",
    openStatusSettings: "设置",
    openRuntimeStatus: "打开运行状态",
    closeRuntimeStatus: "关闭运行状态",
    currentModel: "当前模型",
    gateway: "Gateway",
    agent: "Agent",
    feishu: "飞书",
    companyCloud: "公司云端",
    lastChecked: (value: string) => `最近检查 ${value}`,
    runtimeTones: {
      healthy: "运行正常",
      progress: "正在处理",
      warning: "存在异常",
      neutral: "状态待确认"
    },
    componentStates: {
      ready: "运行中",
      starting: "启动中",
      stopped: "已停止",
      error: "异常"
    },
    channelStates: {
      connected: "已连接",
      connecting: "连接中",
      error: "异常",
      disabled: "已停用",
      unconfigured: "未配置",
      unavailable: "暂不可用"
    },
    cloudStates: {
      not_configured: "未配置",
      migrating: "身份迁移中",
      provisioning: "正在配置",
      connecting: "连接中",
      connected: "已连接",
      offline: "离线",
      error: "异常",
      unsupported: "当前平台不支持"
    }
  },
};

export const homeEn: typeof homeZh = {
  home: {
    runtimeStatusAria: "Live runtime status",
    runtimeStatus: "Runtime status",
    openStatusSettings: "Settings",
    openRuntimeStatus: "Open runtime status",
    closeRuntimeStatus: "Close runtime status",
    currentModel: "Current model",
    gateway: "Gateway",
    agent: "Agent",
    feishu: "Feishu",
    companyCloud: "Company cloud",
    lastChecked: (value: string) => `Checked ${value}`,
    runtimeTones: {
      healthy: "Running normally",
      progress: "In progress",
      warning: "Needs attention",
      neutral: "Status pending"
    },
    componentStates: {
      ready: "Running",
      starting: "Starting",
      stopped: "Stopped",
      error: "Error"
    },
    channelStates: {
      connected: "Connected",
      connecting: "Connecting",
      error: "Error",
      disabled: "Disabled",
      unconfigured: "Not configured",
      unavailable: "Unavailable"
    },
    cloudStates: {
      not_configured: "Not configured",
      migrating: "Migrating device identity",
      provisioning: "Provisioning",
      connecting: "Connecting",
      connected: "Connected",
      offline: "Offline",
      error: "Error",
      unsupported: "Unsupported on this platform"
    }
  },
};
