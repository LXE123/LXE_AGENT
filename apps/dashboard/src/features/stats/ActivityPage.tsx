import { useUiText } from "../../shared/i18n";
import { StatsView } from "./view";
import "./activity.css";

export function ActivityPage({ enabled }: { enabled: boolean }) {
  const t = useUiText();
  return (
    <section className="workspace-view">
      <header className="workspace-view-header">
        <h1>{t.nav.activity}</h1>
        <p>{t.usage.description}</p>
      </header>
      <div className="workspace-view-content">
        <StatsView enabled={enabled} />
      </div>
    </section>
  );
}
