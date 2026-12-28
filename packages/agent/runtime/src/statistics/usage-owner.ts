// The complete owner is a local identity key shared by usage rows and cursors.
// Truncating it could merge two unrelated accounts with the same prefix.
export function normalizeUsageOwner(value?: string): string {
  return value?.trim() || "device";
}
