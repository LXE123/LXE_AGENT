import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import type { HomePick, SkillPayload } from "@lxe/desktop-protocol";
import { useUiText } from "../../shared/i18n";
import { Button } from "../../shared/ui/button";
import { Checkbox } from "../../shared/ui/choice";
import { Dialog } from "../../shared/ui/dialog";
import { sceneGroups } from "./home-model";

export function HomeScenes({ picks, skills, insert, details }: {
  picks: HomePick[]; skills: SkillPayload[]; insert(text: string): void; details(id: string): void;
}) {
  const copy = useUiText().workbenchIndex.home;
  const [scene, choose] = useState("");
  const [selection, select] = useState<string[]>([]);
  const groups = sceneGroups(picks);
  const active = groups.find(group => group.label === scene);
  const installed = (item: HomePick) => skills.some(skill => skill.name === item.name);
  const selected = active?.items.filter(item => installed(item) && selection.includes(item.id)) ?? [];
  if (!picks.length) return null;
  return <div className="home-scenes" role="group" aria-label={copy.scenes}>
    {groups.map(({ label, items }) => <Button key={label} variant="secondary" shape="pill"
      aria-haspopup="dialog" onClick={() => {
        choose(label);
        select(items.filter(installed).map(item => item.id));
      }}><span className="home-truncate">{label}</span></Button>)}
    {active && <Dialog title={scene} description={active.items.some(installed) ? copy.choose : copy.installFirst} size="sm" onClose={() => choose("")}
      footer={<><Button onClick={() => choose("")}>{copy.cancel}</Button>
        {active.items.some(installed) && <Button variant="primary" disabled={!selected.length} onClick={() => {
          // Only explicitly selected local names go into the editable draft.
          insert(copy.scenePrompt(scene, selected.map(item => "/" + item.name).join(" ")));
          choose("");
        }}>{copy.compose}</Button>}</>}>
      <div className="home-edit">
        {active.items.map(item => <div className="home-scene-entry" key={item.id}>
          {installed(item) ? <Checkbox checked={selection.includes(item.id)}
            onChange={e => select(e.target.checked ? [...selection, item.id] : selection.filter(id => id !== item.id))}>
            {item.title}</Checkbox> :
            <div className="home-edit-row"><strong>{item.title}</strong>
              <Button size="sm" variant="ghost" trailingIcon={ArrowUpRight} onClick={() => details(item.id)}>{copy.install}</Button>
            </div>}
          <span>{item.reason}</span>
        </div>)}
      </div>
    </Dialog>}
  </div>;
}
