import { MAX_SCREENSHOT_BYTES, MAX_SCREENSHOT_PIXELS } from "./conversation-paste";

// Private main → preload response. Only the bounded PNG preview crosses the context bridge.
export type DraftImageSource = { data_url: string } | {
  bytes: Uint8Array<ArrayBuffer>;
  mime: "image/webp" | "image/gif";
  edge: number;
};

/** Chromium can decode WebP and the first GIF frame even where nativeImage cannot. */
export async function renderDraftPreview(source: DraftImageSource): Promise<{ data_url: string }> {
  if (!("bytes" in source)) return source;
  if (source.bytes.byteLength > MAX_SCREENSHOT_BYTES) throw new Error("Image preview source exceeds 20 MiB");
  const image = await createImageBitmap(new Blob([source.bytes], { type: source.mime }));
  try {
    const { width, height } = image;
    if (width * height > MAX_SCREENSHOT_PIXELS) throw new Error(`Image preview exceeds ${MAX_SCREENSHOT_PIXELS} pixels`);
    const scale = Math.min(1, source.edge / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot create image preview canvas");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { data_url: canvas.toDataURL() };
  } finally { image.close(); }
}
