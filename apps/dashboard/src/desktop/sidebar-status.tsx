import { Tooltip } from "../shared/ui/tooltip";
import { useUiText } from "../shared/i18n";
import { BrandMark } from "../shared/ui/brand-mark";
import { AccountAvatar } from "./account-avatar";
import { UpdateControl } from "./update-control";

export function SidebarStatus({ avatarId, onOpen }: { avatarId?: string | undefined; onOpen: () => void }) {
  const t = useUiText();
  const mark = <BrandMark animation="idle" />;
  return (
    <div className="sidebar-status-card">
      <Tooltip content={t.sidebar.statusAndSettings}>
        <button
          aria-label={t.sidebar.statusAndSettings}
          className="sidebar-settings-button"
          type="button"
          onClick={onOpen}
        >
          <span className="sidebar-status-icon">
            {avatarId && window.lxe?.desktop.getAccountAvatar
              ? <AccountAvatar key={avatarId} id={avatarId} load={window.lxe.desktop.getAccountAvatar} fallback={mark} />
              : mark}
          </span>
          <span className="sidebar-status-copy">
            <span className="sidebar-status-title">{t.sidebar.statusAndSettings}</span>
          </span>
        </button>
      </Tooltip>
      <UpdateControl />
    </div>
  );
}
