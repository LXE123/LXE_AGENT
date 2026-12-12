import Ajv from "ajv";

export const VIDEO_TOOL = "aliyun_videogen";
export const MODEL = "happywan";
const DEFAULT_RESOLUTION = "720P";
const mediaLimits = { first_frame: 1, last_frame: 1, reference_image: 50, reference_video: 10, reference_audio: 10 };
export type Media = { type: keyof typeof mediaLimits; source: string };
type TaskType = "auto" | "reference" | "edit" | "extend";
type Input = {
  prompt?: string; filename?: string; media?: Media[]; task_type?: TaskType; duration?: number;
  resolution?: string; ratio?: string; audio?: boolean; task_id?: string;
};

export const videoTool = {
  name: VIDEO_TOOL,
  description: "Generate, edit or extend video with Alibaba Cloud HappyWan. Submit once, then call with only the returned task_id to wait for and save the MP4.",
  inputSchema: {
    type: "object" as const, additionalProperties: false,
    properties: {
      task_id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,128}$", description: "Resume an existing task. Pass this field alone." },
      prompt: { type: "string", minLength: 1, maxLength: 25000 },
      filename: { type: "string", description: "On submission, choose a short local output name in the user's language. Omit directories and the .mp4 extension." },
      media: { type: "array", minItems: 1, maxItems: 70, items: {
        type: "object", required: ["type", "source"], additionalProperties: false, properties: {
          type: { type: "string", enum: Object.keys(mediaLimits) },
          source: { type: "string", minLength: 1, description: "Local media file path, public HTTP(S) URL or temporary oss:// URL. Local files are uploaded to Bailian temporary storage." },
        },
      } },
      task_type: { type: "string", enum: ["auto", "reference", "edit", "extend"], description: "Text and frame inputs use auto. Reference media defaults to reference. Choose edit or extend for an existing video." },
      resolution: { type: "string", enum: ["480P", "720P", "1080P"], default: DEFAULT_RESOLUTION },
      duration: { type: "integer", anyOf: [{ const: -1 }, { minimum: 2, maximum: 45 }], description: "Seconds, or -1 for automatic duration. Editing requires -1." },
      ratio: { type: "string", enum: ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] },
      audio: { type: "boolean", description: "Include generated audio (default true)." },
    },
  },
};
const ajv = new Ajv();
const validate = ajv.compile<Input>(videoTool.inputSchema);

export function parseRequest(input: unknown) {
  if (!validate(input)) throw new Error(ajv.errorsText(validate.errors));
  if (input.task_id) {
    if (Object.keys(input).length !== 1) throw new Error("Pass task_id alone to resume a video task.");
    return { kind: "poll" as const, id: input.task_id };
  }
  const media = input.media ?? [];
  const counts = { first_frame: 0, last_frame: 0, reference_image: 0, reference_video: 0, reference_audio: 0 };
  for (const { type, source } of media) {
    if (!source.trim()) throw new Error("A media source is required.");
    if (++counts[type] > mediaLimits[type]) throw new Error(`Too many ${type} inputs (maximum ${mediaLimits[type]}).`);
  }
  const frames = counts.first_frame + counts.last_frame;
  const prompt = input.prompt?.trim();
  const task = input.task_type ?? (media.length && !frames ? "reference" : "auto");
  if (!prompt && !media.length) throw new Error("Text-to-video requires a prompt.");
  if ((frames || !media.length) && task !== "auto") throw new Error("Text and frame generation require task_type auto.");
  if (frames && frames !== media.length) throw new Error("Frame images cannot be mixed with reference media.");
  if ((task === "edit" || task === "extend") && !counts.reference_video) throw new Error(`${task} requires a reference_video.`);
  if (task === "extend" && counts.reference_video !== media.length) throw new Error("Explicit extend tasks accept only reference videos.");
  if ((task === "edit" || task === "extend") && input.ratio && input.ratio !== "adaptive") throw new Error("Edit and extend tasks require adaptive ratio.");
  if (task === "edit" && input.duration !== undefined && input.duration !== -1) throw new Error("Video editing requires automatic duration (-1).");
  const parameters = { reference_task_type: task, ratio: input.ratio ?? "adaptive", duration: input.duration ?? -1,
    resolution: input.resolution ?? DEFAULT_RESOLUTION, ...(input.audio !== undefined && { audio: input.audio }) };
  return { kind: "submit" as const, filename: input.filename, media, prompt, parameters };
}
