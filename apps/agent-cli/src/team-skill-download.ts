import { harnessFetch } from "@lxe/runtime";
import { parseTeamInstallTicket, type TeamInstallTicket } from "@lxe/desktop-protocol/team-skills";
import { readTeamZip } from "@lxe/desktop-protocol/team-zip";
export { readTeamZip };

export async function downloadTeamSkill(raw: TeamInstallTicket): Promise<Buffer> {
  const ticket = parseTeamInstallTicket(raw);
  try {
    const response = await harnessFetch(ticket.downloadUrl, {
      signal: AbortSignal.timeout(60_000), redirect: "error", credentials: "omit",
    });
    return await readTeamZip(response, ticket.size, ticket.sha256);
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/https?:\/\/[^\s"']+/gi, "[签名地址]") : "网络请求失败";
    throw new Error("下载 ZIP 失败：" + reason);
  }
}
