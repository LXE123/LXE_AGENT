import type { DesktopSkillType } from "@lxe/desktop-protocol";
import { skillDisplayName } from "../skill-labels";

export const skillsZh = {
  skills: {
    subtitle: "浏览 Agent 可加载的技能、命令与参考资料。",
    itemUnit: "个技能",
    empty: "当前 agent 暂无可用 skill。",
    refs: (count: string) => `${count} 个引用`,
    commandUnit: "个命令",
    maintenanceCommands: "维护命令",
    maintenanceDescription: "系统维护与诊断入口",
    maintenanceNote: "由 Bun Maintenance 自动调度，也可手动执行；它不是模型 Tool。",
  },
  userSkills: {
    add: "添加技能", userDirectory: "用户目录", use: "在对话中使用",
    delete: "移至回收目录", disabled: "已禁用", unavailable: "不可用",
    permission: "当前设备权限不允许使用。", files: "技能文件", binary: "此文件为二进制资源，请在本地查看。",
    truncated: "预览已截断，仅显示前 256 KiB。", recycled: "已移至回收目录，可通过对话恢复：",
    shared: "共享技能", official: "官方技能",
    createPrompt: "请帮我创建一个可复用的技能。我的需求是：",
    usePrompt: (name: string) => `请使用 ${name} 技能。我的任务是：`,
    useInterrupted: "打开对话时已切换到其他对话，未写入技能草稿，请重新点击「开始使用」。",
  },
  teamSkills: { name: "团队技能目录", backToCatalog: "回到技能目录", retry: "重试", openInBrowser: "在浏览器中打开团队技能目录" },
  skillModal: {
    more: "更多", info: "技能信息", hideInfo: "收起技能信息",
    technicalName: "技能标识", category: "分类", origin: "来源",
    location: "位置",
    references: "引用文件",
    loadingReference: "加载中...",
    copySource: "复制原文",
    loadingContent: "正在加载 skill 内容...",
    modeAria: "Skill 内容展示模式",
    preview: "预览",
    source: "原文"
  },
  skillDisplayName: (name: string, label?: string) => skillDisplayName(name, "zh", label),
  skillTypeName: (entry: DesktopSkillType) => entry.name_zh,
  unregisteredSkillType: (id: string) => `${id} · 未登记`,
};

export const skillsEn: typeof skillsZh = {
  skills: {
    subtitle: "Browse the skills, commands, and references available to the agent.",
    itemUnit: "skills",
    empty: "No skills are available for the current agent.",
    refs: (count: string) => `${count} refs`,
    commandUnit: "commands",
    maintenanceCommands: "Maintenance commands",
    maintenanceDescription: "System maintenance and diagnostics",
    maintenanceNote: "Scheduled by Bun Maintenance and available for manual use; this is not a model Tool.",
  },
  userSkills: {
    add: "Add skill", userDirectory: "User directory", use: "Use in conversation",
    delete: "Move to recycle folder", disabled: "Disabled", unavailable: "Unavailable",
    permission: "Unavailable under the current device permissions.", files: "Skill files", binary: "This is a binary resource. View it locally.",
    truncated: "Preview truncated to the first 256 KiB.", recycled: "Moved to the recycle folder. Ask in a conversation to restore:",
    shared: "Shared skill", official: "Official skill",
    createPrompt: "Help me create a reusable skill. My requirements are:",
    usePrompt: (name: string) => `Use the ${name} skill. My task is:`,
    useInterrupted: "The conversation changed before the skill draft was written. Click 开始使用 again.",
  },
  teamSkills: { name: "Team skills catalog", backToCatalog: "Return to catalog", retry: "Retry", openInBrowser: "Open team skills catalog in browser" },
  skillModal: {
    more: "More", info: "Skill information", hideInfo: "Hide skill information",
    technicalName: "Skill identifier", category: "Category", origin: "Source",
    location: "Location",
    references: "References",
    loadingReference: "loading...",
    copySource: "Copy source",
    loadingContent: "Loading skill content...",
    modeAria: "Skill content display mode",
    preview: "Preview",
    source: "Source"
  },
  skillDisplayName: (name: string, label?: string) => skillDisplayName(name, "en", label),
  skillTypeName: (entry: DesktopSkillType) => entry.name_en,
  unregisteredSkillType: (id: string) => `${id} · Unregistered`,
};
