import { constants } from "node:fs";
import { copyFile, link, mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { dirname, join, win32 } from "node:path";

type Format = "png" | "mp4";

export function mediaStem(filename: string | undefined): string {
  // win32.basename recognizes both slash styles, including on macOS.
  const name = win32.basename(filename?.trim() ?? "")
    .replace(/(?:\.(?:png|jpe?g|webp|gif|mp4|mov|webm))+$/iu, "")
    .replace(/[<>:"/\\|?*\p{Cc}]+/gu, "-")
    .replace(/^[.\s-]+/u, "");
  // Leave room for the numeric suffix and extension even at four bytes per code point.
  const stem = Array.from(name).slice(0, 60).join("").replace(/[.\s-]+$/u, "");
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/iu.test(stem) ? "_" + stem : stem;
}

function fallbackStem(format: Format) {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${format === "png" ? "图片" : "视频"}-${day}-${time}`;
}

async function publish(temporary: string, path: string) {
  // A rename could replace a concurrent result. Link the completed file exclusively.
  try {
    await link(temporary, path);
  } catch (error) {
    if (!["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    // Filesystems such as exFAT do not support hard links.
    await copyFile(temporary, path, constants.COPYFILE_EXCL);
  }
}

/** The caller rechecks the same private staging path against its original write boundary. */
export async function saveMediaFile(
  checkedTemporary: () => string, filename: string | undefined, format: Format,
  signal: AbortSignal, write: (file: FileHandle) => Promise<void>,
) {
  await mkdir(dirname(checkedTemporary()), { recursive: true });
  const temporary = checkedTemporary();
  const file = await open(temporary, "wx+", 0o600);
  try {
    try { await write(file); } finally { await file.close(); }
    const stem = mediaStem(filename) || fallbackStem(format);
    for (let n = 1; ; n++) {
      signal.throwIfAborted();
      const path = join(dirname(checkedTemporary()), `${stem}${n === 1 ? "" : "-" + n}.${format}`);
      try {
        await publish(temporary, path);
        return path;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  } finally { await unlink(temporary); }
}
