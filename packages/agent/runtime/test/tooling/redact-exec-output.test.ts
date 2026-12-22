import { expect, test } from "bun:test";
import { redactExecOutput } from "../../src/tooling/coding/redact-exec-output";

test("exec masks repeated values across every possible byte split including embedded UTF-8", () => {
  const input = Buffer.from("开头:sample-key|another-secret|sample-key尾sample");
  for (let split = 0; split <= input.length; split++) {
    const filter = redactExecOutput(["sample-key", "another-secret"]);
    const result = Buffer.concat([filter(input.subarray(0, split)), filter(input.subarray(split)), filter()]);
    expect(result.toString()).toBe("开头:[REDACTED]|[REDACTED]|[REDACTED]尾sample");
  }
  const filter = redactExecOutput(["sample-key"]);
  expect(filter(Buffer.from("sample-")).length).toBe(0);
  expect(Buffer.from(filter(Buffer.from("key"))).toString()).toBe("[REDACTED]");
});
