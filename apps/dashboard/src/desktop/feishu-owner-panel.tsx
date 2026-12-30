import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useState } from "react";
import type { FeishuOwnerPayload } from "@lxe/desktop-protocol";
import { queryError, useFeishuOwnerAction, useFeishuOwnerQuery } from "../api/queries";
import { copyTextToClipboard } from "../shared/content";
import { useUiText } from "../shared/i18n";
import { ICON } from "../shared/icon-size";
import { Badge } from "../shared/ui/badge";
import { Button } from "../shared/ui/button";
import { Notice } from "../shared/ui/notice";
import "./feishu-owner-panel.css";

function PairingCode({ code, expires_at }: NonNullable<FeishuOwnerPayload["pairing"]>) {
  const t = useUiText().desktop.feishu.owner;
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  async function copy() {
    try {
      await copyTextToClipboard(code);
      setCopied(true);
      setError("");
    } catch (cause) {
      setCopied(false);
      setError(queryError(cause));
    }
  }
  return (
    <>
      <div className="desktop-feishu-owner-code">
        <div className="desktop-feishu-code-control">
          <code>{code}</code>
          <Button aria-label={t.copyCode} variant="ghost" icon={copied ? Check : Copy} onClick={copy}>
            <span aria-live="polite">{copied ? t.copied : t.copy}</span>
          </Button>
        </div>
        <time dateTime={expires_at}>{t.expiresAt(new Date(expires_at))}</time>
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </>
  );
}

export function FeishuOwnerPanel({ appId, team }: { appId: string; team: boolean }) {
  const t = useUiText().desktop.feishu.owner;
  const status = useFeishuOwnerQuery(appId);
  const action = useFeishuOwnerAction(appId);
  const owner = status.data;
  const failed = owner?.connection_state === "failed" || Boolean(owner?.connection_error);
  const error = action.error ?? status.error;
  return (
    <section className="desktop-feishu-owner" aria-labelledby="feishu-owner">
      <div className="desktop-feishu-heading">
        <h4 id="feishu-owner">{team ? t.admin : t.title}</h4>
        <span aria-live="polite">
          {owner?.available ? (
            <Badge size="md" tone={owner.paired ? "success" : owner.pairing ? "accent" : "neutral"}>
              {owner.paired ? t.paired : owner.pairing ? t.waiting : t.unpaired}
            </Badge>
          ) : null}
        </span>
      </div>
      {team && <p>{t.adminHint}</p>}
      {failed ? (
        <Notice tone="danger" title={t.failed} action={
          <Button loading={action.isPending} onClick={() => action.mutate("channels.feishu.reconnect")}>
            {action.isPending ? t.reconnecting : t.reconnect}
          </Button>
        }>
          {owner?.connection_error}
        </Notice>
      ) : !owner?.available ? (
        <p role="status">{status.isPending ? t.loading : owner?.connection_state === "reconnecting" ? t.reconnecting : t.unavailable}</p>
      ) : (
        <>
          {owner.paired ? (
            <p className="desktop-feishu-bound-account">
              <strong>{owner.owner_open_id_masked}</strong>
              <time dateTime={owner.paired_at}>{t.pairedAt(new Date(owner.paired_at))}</time>
            </p>
          ) : null}
          {owner.pairing ? (
            <>
              <p>{t.codeHint}</p>
              <PairingCode key={owner.pairing.code} {...owner.pairing} />
            </>
          ) : !owner.paired ? <p>{t.pairHint}</p> : null}
          <div className="desktop-feishu-actions">
            {owner.pairing ? (
              <a className="desktop-feishu-chat-link" href={`https://applink.feishu.cn/client/bot/open?appId=${encodeURIComponent(appId)}`}
                target="_blank" rel="noopener noreferrer">
                {t.openChat}<ArrowUpRight size={ICON.sm} aria-hidden="true" />
              </a>
            ) : null}
            <Button
              variant={owner.paired || owner.pairing ? "secondary" : "primary"}
              loading={action.isPending}
              onClick={() => action.mutate("channels.feishu.owner.pair")}
            >
              {action.isPending ? t.starting : owner.pairing ? t.newCode : owner.paired ? t.rebind : t.pair}
            </Button>
          </div>
        </>
      )}
      {error ? <Notice tone="danger">{queryError(error)}</Notice> : null}
    </section>
  );
}
