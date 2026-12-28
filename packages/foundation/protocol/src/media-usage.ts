import { z } from "zod";

export const MEDIA_USAGE_META = "lxe/usage";

// Only this subset of MCP response metadata may cross into local usage storage.
const count = z.int().nonnegative();
const model = z.string().trim().min(1).max(256);
const breakdown = z.object({ image_tokens: count, text_tokens: count }).partial();
const tokens = { input_tokens: count, output_tokens: count, total_tokens: count };
export const mediaUsageSchema = z.object({
  kind: z.literal("image"),
  provider: z.string().trim().min(1).max(64),
  model,
  credential_source: z.enum(["personal", "company"]),
  input_images: count,
  generated_images: count,
  usage: z.object({
    ...tokens, input_tokens_details: breakdown, output_tokens_details: breakdown,
    input_images: count, generated_images: count,
  }).partial().optional(),
  svg_usage: z.object({ ...tokens, reasoning_tokens: count, model }).partial().optional(),
});

export type MediaUsage = z.infer<typeof mediaUsageSchema>;
