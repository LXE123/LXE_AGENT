import { z } from "zod";
import { background, count, generatedImages, imageData, modelId, text, usageFields, type Reference } from "./provider";

export const ARK_MODEL = "doubao-seedream-5-5-261028";

export async function arkRequest(fields: Record<string, string>, references: Reference[], signal: AbortSignal) {
  const sources: string[] = [];
  for (const { blob } of references) {
    signal.throwIfAborted();
    sources.push(`data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`);
  }
  return { url: "https://ark.cn-beijing.volces.com/api/v3/images/generations",
    body: JSON.stringify({ ...fields, response_format: "b64_json", watermark: false, ...(sources.length ? { image: sources } : {}) }) };
}

// Layer and text metadata exist only for decomposition responses.
const coordinates = z.array(z.int()).length(4);
const box = z.object({ absolute: coordinates, normalized: coordinates }).optional().catch(undefined);
const style = z.object({
  similar_font_family: z.string(), font_size: z.number(), letter_spacing: z.number(), foreground_color: z.string(),
  bold: z.boolean(), italic: z.boolean(), underline: z.boolean(), strikethrough: z.boolean(),
  shadow: z.boolean(), translucent: z.boolean(),
}).partial();
const recognition = z.object({
  text,
  lines: z.array(z.object({
    bounding_box: box, unrotated_bounding_box: box, rotation_angle: z.number().optional(),
    runs: z.array(z.object({ text, style: style.optional() })),
  })),
});
const image = imageData.extend({
  size: text, output_format: z.enum(["png", "jpeg"]).optional().catch(undefined), background,
  z_index: count, name: text, description: text, bounding_box: box,
  text_recognition: recognition.optional().catch(undefined),
});
const arkResponse = z.object({
  created: count,
  model: modelId,
  safety_identifier: text,
  data: z.array(image.catch({})).default([]).catch([]),
  error: z.unknown().optional(),
  usage: usageFields({ generated_images: count, input_images: count, output_tokens: count, total_tokens: count }),
});

export function parseArkResponse(raw: unknown, requestedModel: string, references: number) {
  const response = arkResponse.parse(raw);
  const images = generatedImages(response.data);
  const usage = {
    kind: "image", provider: "volcengine", model: response.model ?? requestedModel,
    input_images: response.usage?.input_images ?? references,
    generated_images: response.usage?.generated_images ?? images.length,
    ...(response.usage && { usage: response.usage }),
  } as const;
  return { response, images, usage, hasReportedUsage: !!response.usage };
}
