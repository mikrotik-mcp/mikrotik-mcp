import { tabTrack } from "../../kit/tab-track";
import { Gauge, History, Workflow, BookOpen, Route } from "lucide-react";
import { labs } from "../../../../src/network-lab";
import type { Lab } from "../../../../src/network-lab/model";
import { PageScrollArea } from "../../app/dashboard-scroll";
import { MonitorButton } from "../../components/monitoring-ui";

const icons = {
  Performance: Gauge,
  History,
  Operations: Workflow,
  Knowledge: BookOpen,
  Routing: Route,
};
const categories = [...new Set(labs.map((l) => l.group))].map((group) => ({
  id: group,
  title: group,
  icon: icons[group],
}));

function Switcher({
  label,
  items,
  value,
  choose,
  kind,
}: {
  label: string;
  items: { id: string; title: string; icon?: typeof Gauge }[];
  value: string;
  choose: (id: string) => void;
  kind: "groups" | "tabs";
}) {
  return (
    <PageScrollArea orientation="horizontal" className="nl-strip">
      <div
        className={`nl-track nl-${kind}`}
        role="group"
        aria-label={label}
        ref={tabTrack}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = buttons.findIndex((b) => b === event.target);
          if (index < 0) return;
          event.preventDefault();
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : (index + (event.key === "ArrowLeft" ? -1 : 1) + buttons.length) % buttons.length;
          buttons[next].focus();
        }}
      >
        {items.map(({ id, title, icon: Icon }) => (
          <MonitorButton
            key={id}
            type="button"
            variant="ghost"
            aria-pressed={id === value}
            onClick={() => choose(id)}
          >
            {Icon && <Icon aria-hidden="true" size={16} />}
            {title}
          </MonitorButton>
        ))}
      </div>
    </PageScrollArea>
  );
}

export function AnalysisNav({ lab, select }: { lab: Lab; select: (id: string) => void }) {
  return (
    <nav className="nl-analysis" aria-label="Network Lab">
      {categories.length > 1 && (
        <Switcher
          kind="groups"
          label="Analysis categories"
          items={categories}
          value={lab.group}
          choose={(group) => {
            if (group !== lab.group) select(labs.find((l) => l.group === group)!.id);
          }}
        />
      )}
      <Switcher
        kind="tabs"
        label={lab.group}
        items={labs.filter((l) => l.group === lab.group)}
        value={lab.id}
        choose={select}
      />
    </nav>
  );
}
