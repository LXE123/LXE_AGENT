/** Keep untrusted group and sender names on one line inside the source label. */
export function sourceDisplayName(value: string): string {
  const name = value.replace(/[\u202a-\u202e\u2066-\u2069]/gu, "")
    .replace(/[\p{Cc}\s\[\]「」]+/gu, " ").trim();
  return Array.from(name).slice(0, 80).join("");
}
