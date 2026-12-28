import "../styles/surface-table.css";
import { Inbox, Play, Settings as SettingsIcon, Layers } from "../ui/icons";
import { useState } from "react";
import { SettingGroup, SettingRow, SettingsPageScope } from "../settings/primitives";
import { IconButton } from "../shell/IconButton";
import { RUN_STATUS_PRESENTATION } from "@octant/theme/work-presentation";
import { ProjectMark } from "../projects/ProjectMark";
import { SidebarThreadRowContent } from "../projects/SidebarThreadRowContent";
import { AgeCell, LeadingMark, StateCell } from "../surface/SurfaceTableCells";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  OctantField,
  OctantFieldDescription,
  OctantFieldError,
  OctantFieldGroup,
  OctantFieldLabel,
} from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { Section, Specimen } from "./Specimen";

const THEME_OPTIONS = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
] as const;

function SidebarSlice() {
  const [active, setActive] = useState("two");
  return (
    <aside className="sidebar gallery-sidebar" aria-label="Sidebar slice">
      <section aria-label="Threads" className="project-section">
        <div className="project-section__header sidebar-section">
          <h2>Threads</h2>
        </div>
        <div className="project-threads">
          {(
            [
              ["one", "Fix the merge queue flake", "3m"],
              ["two", "Add a component gallery", "12m"],
              ["three", "Plan the Settings reorganisation", "2h"],
            ] as const
          ).map(([id, title, age]) => (
            <div className="sidebar-navigation__thread-row" key={id}>
              <OctantButton
                aria-current={active === id ? "page" : undefined}
                className="sidebar-navigation__thread project-threads__thread justify-start"
                onClick={() => setActive(id)}
                type="button"
                variant="bare"
              >
                <SidebarThreadRowContent age={{ label: age }} projectName="octant" title={title} />
              </OctantButton>
            </div>
          ))}
        </div>
      </section>
    </aside>
  );
}

function SettingsGroup() {
  const [dark, setDark] = useState(true);
  const [waiting, setWaiting] = useState(12);
  return (
    <SettingsPageScope.Provider value="app">
      <div className="gallery-settings">
        <SettingGroup label="Appearance" description="How the window looks.">
          <SettingRow
            description="Follows the system unless you pick one."
            label="Theme"
            scope="app"
            settingId="gallery-theme"
          >
            <OctantSelectField aria-label="Theme" defaultValue="system" options={THEME_OPTIONS} />
          </SettingRow>
          <SettingRow
            description="Show the sidebar's icon rail when it is collapsed."
            label="Icon rail"
            scope="app"
            settingId="gallery-rail"
          >
            <OctantSwitch checked={dark} label="Icon rail" onCheckedChange={setDark} />
          </SettingRow>
          <SettingRow
            atDefault={waiting === 8}
            defaultValue="8"
            description="How many wake-ups an agent may have waiting in one thread."
            label="Wake-ups an agent may set in one thread"
            more={
              <p>
                Missed wake-ups count. A recurring wake-up may come due as often as every minute.
              </p>
            }
            scope="app"
            settingId="gallery-wakeups"
          >
            <OctantNumberStepper
              label="Wake-ups an agent may set in one thread"
              max={64}
              min={1}
              onChange={setWaiting}
              value={waiting}
            />
          </SettingRow>
        </SettingGroup>
      </div>
    </SettingsPageScope.Provider>
  );
}

const PAGE_TABLE_NOW = Date.parse("2026-12-01T12:00:00.000Z");

/**
 * The page table as Agents, Artifacts and Automations draw it: the page names
 * its columns, and the head, the rows, the hover, the open button and the
 * shared cells are the table's (styles/surface-table.css).
 */
function PageTable() {
  const rows = [
    ["Summarize the design", "Design chat · Chat · Atlas", "Atlas", "running", 20],
    [
      "Compare the two pricing pages",
      "Pricing review · Chat · Storefront",
      "Storefront",
      "completed",
      60,
    ],
    [
      "List the open accessibility issues",
      "Release checklist · Code · Octant",
      "Octant",
      "failed",
      1080,
    ],
  ] as const;
  return (
    <div className="gallery-page-table">
      <div aria-hidden="true" className="surface-table__head">
        <span>Agent</span>
        <span>Status</span>
        <span>Started</span>
      </div>
      <ul aria-label="Agent runs" className="surface-table__rows">
        {rows.map(([name, where, project, status, minutesAgo]) => (
          <li className="surface-table__row" key={name}>
            <OctantButton
              className="surface-table__open surface-table__open--cells surface-table__open--top gallery-page-table__open"
              type="button"
              variant="bare"
            >
              <span className="surface-table__lead">
                <LeadingMark>
                  <ProjectMark name={project} projectId={project} size={20} />
                </LeadingMark>
                <span className="surface-table__text">
                  <span className="oct-row-label surface-table__label">{name}</span>
                  <span className="oct-meta surface-table__meta">{where}</span>
                </span>
              </span>
              <StateCell state={RUN_STATUS_PRESENTATION[status]} />
              <AgeCell
                at={new Date(PAGE_TABLE_NOW - minutesAgo * 60_000).toISOString()}
                now={PAGE_TABLE_NOW}
              />
            </OctantButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PatternSections() {
  return (
    <Section
      caption="Patterns built only from the real pieces above and the classes the app's own screens use."
      id="patterns"
      title="Composed patterns"
    >
      <Specimen
        adapters={["OctantButton"]}
        props={`.project-section header + .sidebar-navigation__thread rows (SidebarThreadRowContent), aria-current="page" on the selected row`}
        note="group label, rows, a selected row and counts"
      >
        <SidebarSlice />
      </Specimen>
      <Specimen
        adapters={["OctantSelectField", "OctantSwitch"]}
        props={`<SettingGroup><SettingRow label description scope more? defaultValue? atDefault?>{OctantSelectField | OctantSwitch | OctantNumberStepper}</SettingRow></SettingGroup>`}
        note="a Settings form-row group; the last row names its default beside the stepper and keeps the rest behind More"
        wide
      >
        <SettingsGroup />
      </Specimen>
      <Specimen
        adapters={["OctantButton"]}
        props={`.surface-table__head + ul.surface-table__rows > li.surface-table__row > OctantButton.surface-table__open.surface-table__open--cells; --surface-table-columns on the page`}
        note="the page table: a head naming the columns once, hairline rows on its columns, a leading mark, the Row label over a Meta line, and the shared state and age cells"
        wide
      >
        <PageTable />
      </Specimen>
      <Specimen
        adapters={[
          "OctantField",
          "OctantFieldGroup",
          "OctantFieldLabel",
          "OctantFieldDescription",
          "OctantFieldError",
        ]}
        props={`OctantFieldGroup > OctantField > OctantFieldLabel + OctantInput + OctantFieldDescription | OctantFieldError (aria-invalid)`}
        note="a stacked form field with its description and its error"
      >
        <OctantFieldGroup>
          <OctantField>
            <OctantFieldLabel htmlFor="gallery-name">Project name</OctantFieldLabel>
            <OctantInput defaultValue="octant" id="gallery-name" />
            <OctantFieldDescription>Shown in the sidebar.</OctantFieldDescription>
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor="gallery-folder">Folder</OctantFieldLabel>
            <OctantInput aria-invalid="true" defaultValue="/missing" id="gallery-folder" />
            <OctantFieldError>That folder does not exist.</OctantFieldError>
          </OctantField>
        </OctantFieldGroup>
      </Specimen>
      <Specimen
        adapters={[
          "OctantEmpty",
          "OctantEmptyRoot",
          "OctantEmptyHeader",
          "OctantEmptyMedia",
          "OctantEmptyEyebrow",
          "OctantEmptyTitle",
          "OctantEmptyDescription",
          "OctantEmptyContent",
        ]}
        props={`<OctantEmpty icon eyebrow title message action />`}
        note="an empty state; its parts are what OctantEmpty composes"
        wide
      >
        <OctantEmpty
          action={<OctantButton type="button">Start a thread</OctantButton>}
          eyebrow="Nothing yet"
          icon={<Inbox aria-hidden="true" size={24} />}
          message="Threads that need you appear here."
          title="The inbox is empty"
        />
      </Specimen>
      <Specimen
        props={`<OctantEmpty state layout="card" eyebrow title message action />`}
        note="a named state inside a pane: the glyph comes from the state, the action is one button"
        wide
      >
        <OctantEmpty
          action={{ label: "Retry connection", onClick: () => {} }}
          eyebrow="Connection"
          message="The local Octant server is unavailable."
          state="disconnected"
          title="Octant is disconnected"
        />
      </Specimen>
      <Specimen
        props={`<OctantEmpty state layout="page" title message action />`}
        note="a state that is the whole window: the dotted mark, a centred title, a text link back"
        wide
      >
        <OctantEmpty
          action={{ label: "Sign in again", onClick: () => {} }}
          layout="page"
          message="Click Sign in again to refresh your session."
          state="warning"
          title="Your session expired"
        />
      </Specimen>
      <Specimen
        props={`<OctantEmpty layout="line" icon title detail action tone? />`}
        note="the quiet text empty state surfaces use; tone lane for one empty column"
        wide
      >
        <OctantEmpty
          action={
            <OctantButton size="sm" type="button" variant="outline">
              Open terminal
            </OctantButton>
          }
          detail="Open one from the dock."
          icon={<Layers aria-hidden="true" size={24} />}
          layout="line"
          title="No terminals open"
        />
      </Specimen>
      <Specimen
        props={`.project-action-buttons: OctantButton size="sm" variant="ghost" + IconButton`}
        note="the shape of a button at the sheet's corner: the rail button's height and the control radius"
      >
        <div className="project-action-buttons">
          <OctantButton size="sm" type="button" variant="ghost">
            <Play aria-hidden="true" size={16} />
            Run
          </OctantButton>
          <OctantButton size="sm" type="button" variant="ghost">
            Worktrees
          </OctantButton>
          <IconButton icon={SettingsIcon} label="Settings" />
        </div>
      </Specimen>
    </Section>
  );
}
