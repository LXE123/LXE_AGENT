import { sanitizeLogValueWithPolicy } from "@lxe/core";

export const redactCredentialText = (text: string): string => {
  // SyntaxError excerpts may quote JSON keys; the logger also handles unquoted key=value text.
  const redacted = text.replace(
    /("(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|cookie|password|signature)"\s*:\s*)"(?:\\.|[^"\\])*"/giu,
    '$1"[redacted]"',
  );
  return String(sanitizeLogValueWithPolicy(redacted, { maxString: 32_768 }));
};

export const safeErrorText = (text: string): string => {
  const sanitized = redactCredentialText(text);
  const bytes = new TextEncoder().encode(sanitized);
  if (bytes.length <= 8_192) return sanitized;
  return `${new TextDecoder().decode(bytes.slice(0, 8_160))}… [truncated]`;
};
