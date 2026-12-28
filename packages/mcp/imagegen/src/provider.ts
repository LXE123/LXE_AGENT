import { z } from "zod";

export type Reference = { blob: Blob; name: string };

// Optional metadata can be missing or malformed independently of the image.
export const count = z.int().nonnegative().optional().catch(undefined);
export const text = z.string().optional().catch(undefined);
export const background = z.enum(["transparent", "opaque"]).optional().catch(undefined);
export const modelId = z.string().trim().min(1).optional().catch(undefined);

// Only documented counters survive. Do not emit empty usage objects on errors.
export function usageFields<T extends z.ZodRawShape>(fields: T) {
  return z.object(fields).optional().catch(undefined).transform(value =>
    value && Object.values(value).some(field => field !== undefined) ? value : undefined);
}

export const imageData = z.object({
  b64_json: z.string().refine(s => s.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/u.test(s)).optional().catch(undefined),
  url: z.httpUrl().optional().catch(undefined),
  // Preserve the provider's full error for the existing redacted diagnostics.
  error: z.unknown().optional(),
});

export function generatedImages(data: z.infer<typeof imageData>[]) {
  return data.filter(item => !item.error && (item.b64_json || item.url));
}
