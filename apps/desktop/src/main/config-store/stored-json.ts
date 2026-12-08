/** Both V8 and JavaScriptCore can quote the JSON input in a SyntaxError. */
export function redactJsonErrorMessage(message: string): string {
  return message
    .replace(/^(Unexpected token) [\s\S]*?, [\s\S]* is not valid JSON$/u, "$1 [redacted], [redacted] is not valid JSON")
    .replace(/^"[\s\S]*" is not valid JSON$/u, "[redacted] is not valid JSON")
    .replace(/^(JSON Parse error: Unexpected identifier) "[\s\S]*"$/u, "$1 [redacted]");
}

/** Repository exceptions can reach the startup logger after recovery skips unreadable settings. */
export function parseStoredJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) {
      const message = redactJsonErrorMessage(error.message);
      if (message !== error.message) throw new SyntaxError(message);
    }
    throw error;
  }
}
