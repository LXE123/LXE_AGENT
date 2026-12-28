import { expect, test } from "bun:test";
import { parseOpenAIResponse } from "../src/openai";
import { parseArkResponse } from "../src/volcengine";

test("OpenAI retains image and edit fields while only reporting recognized usage", () => {
  const usage = {
    input_tokens: 12, input_tokens_details: { text_tokens: 2, image_tokens: 10 },
    output_tokens: 40, output_tokens_details: { text_tokens: 0, image_tokens: 40 }, total_tokens: 52,
  };
  const svg_usage = { model: "svg-author", input_tokens: 10, reasoning_tokens: 6, output_tokens: 9, total_tokens: 19 };
  const raw = {
    model: "image-version", created: 12345, output_format: "png", background: "transparent",
    quality: "xhigh", size: "1024x1536", safety_identifier: null,
    data: [{ b64_json: "YWJj", encrypted_edit_state: "opaque" }, { revised_prompt: "private", url: "https://example.org/image" }],
    usage, svg_usage,
  } satisfies ReturnType<typeof parseOpenAIResponse>["response"];
  const parsed = parseOpenAIResponse(raw, "requested-model", 3);
  expect(parsed.response).toEqual(raw);
  expect(parsed.usage).toEqual({
    kind: "image", provider: "openai", model: raw.model, input_images: 3, generated_images: 2,
    usage, svg_usage,
  });
});

test("Ark retains layer and rich text geometry separately from the four reported usage counters", () => {
  const bounding_box = { absolute: [20, 30, 400, 600], normalized: [10, 15, 200, 300] };
  const style = {
    similar_font_family: "Example", font_size: 28.5, letter_spacing: 1.5, foreground_color: "#225533",
    bold: true, italic: false, underline: false, strikethrough: false, shadow: true, translucent: false,
  };
  const usage = { input_images: 1, generated_images: 2, output_tokens: 800, total_tokens: 800 };
  const raw = {
    model: "seedream-version", created: 12345, safety_identifier: "private", usage,
    data: [
      { size: "2000x2000", output_format: "jpeg", background: "opaque", z_index: 0, url: "https://example.org/base" },
      { size: "380x570", output_format: "png", background: "transparent", z_index: 1, b64_json: "YWJj",
        name: "标题", description: "文字图层", bounding_box,
        text_recognition: { text: "示例", lines: [{
          bounding_box, unrotated_bounding_box: bounding_box, rotation_angle: -5.2, runs: [{ text: "示例", style }],
        }] } },
      { error: { code: "Rejected", message: "rejected item" } },
    ],
  } satisfies ReturnType<typeof parseArkResponse>["response"];
  const parsed = parseArkResponse(raw, "requested-model", 2);
  expect(parsed.response).toEqual(raw);
  expect(parsed.usage).toEqual({
    kind: "image", provider: "volcengine", model: raw.model, input_images: 1, generated_images: 2, usage,
  });
});

test("Ark preserves reported zero counts and falls back independently when counters are invalid", () => {
  const data = [{ error: { code: "failed" }, b64_json: "YWJj" }, { b64_json: "YWJj" }, { url: "https://example.org/image" }];
  const reported = parseArkResponse({ usage: { input_images: 0, generated_images: 0 } }, "seedream", 2);
  expect(reported.usage).toMatchObject({ generated_images: 0, input_images: 0 });
  const parsed = parseArkResponse({
    data: [null, ...data, { url: "invalid" }, { b64_json: "?" }, {}],
    usage: { input_images: 1, generated_images: -3, total_tokens: 0, output_tokens: 1.5, input_tokens: 4, extra: "private" },
  }, "seedream", 3);
  expect(JSON.parse(JSON.stringify(parsed.usage))).toEqual({
    kind: "image", provider: "volcengine", model: "seedream", input_images: 1, generated_images: 2,
    usage: { input_images: 1, total_tokens: 0 },
  });
  expect(parseArkResponse({ data }, "seedream", 3).usage).toEqual({
    kind: "image", provider: "volcengine", model: "seedream", input_images: 3, generated_images: 2,
  });
});

test("OpenAI counts only result items, never infers token counts or includes arbitrary provider fields", () => {
  const parsed = parseOpenAIResponse({
    data: [{ b64_json: "YWJj" }, { revised_prompt: "private" }, { b64_json: " " }, null],
    usage: { generated_images: 5, input_tokens: "123", output_tokens: 2 ** 53, total_tokens: 35,
      input_tokens_details: { image_tokens: 20, text_tokens: -5, prompt: "private" }, output_tokens_details: {} },
    svg_usage: null,
  }, "fallback", 0);
  expect(JSON.parse(JSON.stringify(parsed.usage))).toEqual({
    kind: "image", provider: "openai", model: "fallback", input_images: 0, generated_images: 1,
    usage: { input_tokens_details: { image_tokens: 20 }, total_tokens: 35 },
  });
  expect(parseOpenAIResponse({ data: [], usage: { private: 123 } }, "fallback", 0).usage.usage).toBeUndefined();
});
