import { RefreshCw } from "lucide-react";
import { queryError, useFeishuGroups } from "../api/queries";
import { useUiText } from "../shared/i18n";
import { Button } from "../shared/ui/button";
import { Switch } from "../shared/ui/choice";
import { Notice } from "../shared/ui/notice";

export function FeishuGroups({ appId }: { appId: string }) {
  const t = useUiText().desktop.feishu;
  const { list, update } = useFeishuGroups(appId);
  const busy = list.isFetching || update.isPending;
  const error = update.error ?? list.error;
  const groups = list.data?.groups ?? [];
  return (
    <section className="desktop-feishu-owner desktop-feishu-groups" aria-labelledby="feishu-groups">
      <div className="desktop-feishu-heading">
        <h4 id="feishu-groups">{t.groups}</h4>
        <Button icon={RefreshCw} loading={list.isFetching} disabled={busy}
          onClick={() => { update.reset(); void list.refetch(); }}>{t.refresh}</Button>
      </div>
      <p>{t.groupHint}</p>
      {error || list.data?.error ? (
        <Notice tone="danger">{error ? queryError(error) : list.data?.error}</Notice>
      ) : !busy && !groups.length ? <p>{t.noGroups}</p> : null}
      {groups.map(group => (
        <div key={group.chat_id} className="desktop-feishu-group">
          <span className="desktop-feishu-bot-name">
            <strong>{group.name || group.chat_id}</strong>
            {group.name && <span>{group.chat_id}</span>}
            {!group.joined && !list.data?.error && <span>{t.left}</span>}
          </span>
          <Switch aria-label={group.name + " " + group.chat_id} checked={group.enabled} disabled={busy}
            onChange={event => update.mutate({ chat_id: group.chat_id, enabled: event.target.checked })} />
        </div>
      ))}
    </section>
  );
}
