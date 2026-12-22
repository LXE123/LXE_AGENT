/** One filter per stream, before previews, transcript, spill files or telemetry.
 * Keep only a possible prefix across reads. Do not decode unrelated binary output. */
export function redactExecOutput(values: string[]) {
  const keys = values.filter(Boolean).map(value => Buffer.from(value)).sort((a, b) => b.length - a.length);
  const mask = Buffer.from("[REDACTED]");
  let pending = Buffer.alloc(0);
  return (chunk?: Uint8Array): Uint8Array => {
    if (!keys.length) return chunk ?? pending;
    const bytes = pending.length ? Buffer.concat([pending, chunk ?? Buffer.alloc(0)]) : Buffer.from(chunk ?? []);
    pending = Buffer.alloc(0);
    const parts: Buffer[] = [];
    let cursor = 0;
    while (cursor < bytes.length) {
      let start = bytes.length;
      let matched = 0;
      for (const key of keys) {
        const index = bytes.indexOf(key, cursor);
        if (index >= 0 && index < start) {
          start = index;
          matched = key.length;
        }
        if (!chunk || index >= 0) continue;
        // A secret may straddle two writes, even when the caller yields mid-command.
        for (let pos = Math.max(cursor, bytes.length - key.length + 1); pos < start; pos++) {
          if (bytes[pos] === key[0] && bytes.subarray(pos).equals(key.subarray(0, bytes.length - pos))) {
            start = pos;
            matched = 0;
            break;
          }
        }
      }
      parts.push(bytes.subarray(cursor, start));
      if (!matched) {
        pending = Buffer.from(bytes.subarray(start));
        break;
      }
      parts.push(mask);
      cursor = start + matched;
    }
    return parts.length === 1 ? parts[0]! : Buffer.concat(parts);
  };
}
