import { z } from "zod";
import { background, count, generatedImages, imageData, modelId, text, usageFields, type Reference } from "./provider";

export const OPENAI_DEFAULT = "gpt-image-2.6-flare";
export const OPENAI_MODELS = [OPENAI_DEFAULT, "gpt-image-2.6-sunburst"];
const qualities = ["low", "medium", "high", "xhigh", "max"] as const;
export const OPENAI_QUALITY = ["auto", ...qualities];

export function openAIRequest(fields: Record<string, string>, references: Reference[]) {
  const base = "https://api.openai.com/v1/images";
  if (!references.length) return { url: base + "/generations", body: JSON.stringify(fields) };
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  for (const { blob, name } of references) body.append("image[]", blob, name);
  return { url: base + "/edits", body };
}

const tokenDetails = usageFields({ image_tokens: count, text_tokens: count });
const image = imageData.extend({ encrypted_edit_state: text, revised_prompt: text });

// Non-streaming ImagesResponse is shared by /generations and /edits.
const imagesResponse = z.object({
  created: count,
  model: modelId,
  background,
  output_format: z.enum(["png", "webp", "jpeg", "gif", "svg"]).optional().catch(undefined),
  quality: z.enum(qualities).optional().catch(undefined),
  safety_identifier: text.nullable(),
  size: text,
  data: z.array(image.catch({})).default([]).catch([]),
  error: z.unknown().optional(),
  usage: usageFields({
    input_tokens: count, input_tokens_details: tokenDetails,
    output_tokens: count, output_tokens_details: tokenDetails, total_tokens: count,
  }),
  svg_usage: usageFields({
    model: modelId, input_tokens: count, output_tokens: count, reasoning_tokens: count, total_tokens: count,
  }),
});

export function parseOpenAIResponse(raw: unknown, requestedModel: string, references: number) {
  const response = imagesResponse.parse(raw);
  const images = generatedImages(response.data);
  const usage = {
    kind: "image", provider: "openai", model: response.model ?? requestedModel,
    input_images: references, generated_images: images.length,
    ...(response.usage && { usage: response.usage }),
    ...(response.svg_usage && { svg_usage: response.svg_usage }),
  } as const;
  return { response, images, usage, hasReportedUsage: !!(response.usage || response.svg_usage) };
}
