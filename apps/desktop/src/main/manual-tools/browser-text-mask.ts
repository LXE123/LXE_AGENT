// Use literal matches for page-provided text. A numeric code must not mask
// part of a longer number such as an order ID.
export function fieldValueMask(values: string[]) {
  const patterns = [...new Set(values)].sort((a, b) => b.length - a.length)
    .map(value => /^\d+$/.test(value) ? new RegExp(`(?<!\\d)${value}(?!\\d)`, "g") : value);
  return (text: string) => {
    for (const pattern of patterns) text = text.replaceAll(pattern, "█");
    return text;
  };
}
