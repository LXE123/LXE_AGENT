// WSClient.start silently returns without a callback for any other App ID.
export function isFeishuAppId(value: string): boolean {
  return /^cli_[0-9a-fA-F]{16}$/.test(value);
}
