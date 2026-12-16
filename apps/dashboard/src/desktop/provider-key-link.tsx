import { ArrowUpRight } from "lucide-react";
import { useUiText } from "../shared/i18n";
import { ICON } from "../shared/icon-size";

// Only link to the provider's own console. No draft or account data in the URL.
const bigModel = "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys";
const keyPages = new Map([
  ["deepseek", "https://platform.deepseek.com/api_keys"],
  ["google", "https://aistudio.google.com/api-keys"],
  ["kimi_coding", "https://www.kimi.com/code/console"],
  ["openai", "https://platform.openai.com/api-keys"],
  ["openrouter", "https://openrouter.ai/settings/keys"],
  ["zhipuai", bigModel],
  ["zhipuai_coding_plan", bigModel],
  ["volcengine", "https://ark.volcengine.com/region:cn-beijing/apikey"],
  ["bailian", "https://help.aliyun.com/zh/model-studio/get-api-key/"],
]);

export function ProviderKeyLink({ provider }: { provider: string }) {
  const t = useUiText().desktop.onboarding;
  const href = keyPages.get(provider);
  return href ? <a className="desktop-provider-key-link" href={href} target="_blank" rel="noopener noreferrer">
    {t.getKey}<ArrowUpRight aria-hidden size={ICON.xs} />
  </a> : null;
}
