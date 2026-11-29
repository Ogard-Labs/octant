import type {
  HostDataMap,
  HostDataMapCredentials,
  HostDataMapLocation,
  HostDataMapNamedLocation,
  HostDataMapOutboundCategory,
  HostDataMapProject,
} from "@octant/contracts/host-data-map";
import type { ReactNode } from "react";
import { SettingsFactList, SettingsPanel, SettingsState } from "../settings/primitives";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";

const UNKNOWN = "unknown";

const CATEGORY_LABELS: Readonly<Record<HostDataMapOutboundCategory["category"], string>> = {
  "provider-calls": "Provider calls",
  "update-checks": "Update checks",
  "marketplace-fetches": "Marketplace fetches",
  "speech-model-downloads": "Speech model",
};

const PROJECT_TYPE_LABELS: Readonly<Record<HostDataMapProject["type"], string>> = {
  chat: "Chat",
  work: "Work",
  code: "Code",
};

export interface HostDataMapViewProps {
  readonly report: HostDataMap;
}

/**
 * Read-only map of what this host stores and where. Renders server facts only:
 * a category the host could not verify is shown as unknown, never filled in.
 */
export function HostDataMapView({ report }: HostDataMapViewProps) {
  return (
    <div className="host-data-map" data-setting-id="data-map" id="settings-data-map">
      <SettingsPanel
        title="Data map"
        description="What this computer stores, and where. Names and places only, never secrets. Read-only."
      >
        <HostFacts report={report} />
      </SettingsPanel>
      <ProjectList report={report} />
      <RelatedActions report={report} />
    </div>
  );
}

function HostFacts({ report }: { readonly report: HostDataMap }) {
  const host = report.host;
  return (
    <div className="settings-panel__stack">
      <SettingsFactList
        facts={[
          { label: "Computer", value: host.displayName },
          {
            label: "Kind",
            value: host.kind === "headless" ? "Headless computer" : "Desktop app",
          },
          ...storeFacts(host.journal, host.projections),
          { label: "Credentials", value: <CredentialsValue credentials={host.credentials} /> },
        ]}
      />
      <NamedLocationList heading="Artifacts" entries={host.artifacts} />
      <NamedLocationList heading="Caches" entries={host.caches} />
      <OutboundList categories={host.outbound} />
    </div>
  );
}

/**
 * Every Project in one section. A section per Project put each Project's name
 * among the page's own sections in the "On this page" row ("panes-demo" between
 * "Data map" and "Backup"), so the row mixed two kinds of thing and ran off the
 * page (maintainer request, 2026-11-29).
 */
function ProjectList({ report }: { readonly report: HostDataMap }) {
  const description = "Storage that belongs to a Project on this computer.";
  if (report.projects.kind === "unknown") {
    return (
      <SettingsPanel title="Projects" description={description}>
        <SettingsState kind="empty">{UNKNOWN}</SettingsState>
      </SettingsPanel>
    );
  }
  if (report.projects.projects.length === 0) {
    return (
      <SettingsPanel title="Projects" description={description}>
        <SettingsState kind="empty">No Projects on this computer.</SettingsState>
      </SettingsPanel>
    );
  }
  return (
    <SettingsPanel title="Projects" description={description}>
      <div className="settings-panel__stack">
        {report.projects.projects.map((project) => (
          <section
            aria-label={project.name}
            className="host-data-map__project"
            key={String(project.projectId)}
          >
            <h3 className="host-data-map__project-name">
              {project.name}
              <span className="oct-meta">{` · ${PROJECT_TYPE_LABELS[project.type]}`}</span>
            </h3>
            <ProjectFacts project={project} />
          </section>
        ))}
      </div>
    </SettingsPanel>
  );
}

function ProjectFacts({ project }: { readonly project: HostDataMapProject }) {
  const facts: Array<{ readonly label: string; readonly value: ReactNode }> = [
    ...storeFacts(project.journal, project.projections),
    { label: "Credentials", value: <CredentialsValue credentials={project.credentials} /> },
  ];
  if (project.boundRoot !== undefined) {
    facts.push({ label: "Bound folder", value: <LocationValue location={project.boundRoot} /> });
  }
  return (
    <div className="settings-panel__stack">
      <SettingsFactList facts={facts} />
      <NamedLocationList heading="Artifacts" entries={project.artifacts} />
      <NamedLocationList heading="Caches" entries={project.caches} />
    </div>
  );
}

/**
 * Where the history lives, and the workspace read from it when that is a
 * separate file. "Journal" and "Projections" named the mechanism; the two
 * were one file on every computer seen, listed twice (maintainer request,
 * 2026-11-29).
 */
function storeFacts(
  history: HostDataMapLocation,
  workspace: HostDataMapLocation,
): ReadonlyArray<{ readonly label: string; readonly value: ReactNode }> {
  const same =
    history.kind === "known" && workspace.kind === "known" && history.path === workspace.path;
  return [
    { label: "History", value: <LocationValue location={history} /> },
    ...(same ? [] : [{ label: "Current state", value: <LocationValue location={workspace} /> }]),
  ];
}

function RelatedActions({ report }: { readonly report: HostDataMap }) {
  return (
    <SettingsPanel
      title="Purge and export"
      description="This map deletes and exports nothing. Use the existing pages for that."
    >
      <ul className="host-data-map__related">
        {report.related.map((action) =>
          action.kind === "thread-retention" ? (
            <li key={action.kind}>
              <a href="#settings-thread-retention">Thread retention and purge</a>
            </li>
          ) : (
            <li key={action.kind}>{action.guidance}</li>
          ),
        )}
      </ul>
    </SettingsPanel>
  );
}

function NamedLocationList(props: {
  readonly heading: string;
  readonly entries: ReadonlyArray<HostDataMapNamedLocation>;
}) {
  if (props.entries.length === 0) return null;
  return (
    <div>
      <h3 className="host-data-map__subheading">{props.heading}</h3>
      <SettingsFactList
        facts={props.entries.map((entry) => ({
          label: entry.name,
          value: <LocationValue location={entry.location} />,
        }))}
      />
    </div>
  );
}

function OutboundList(props: { readonly categories: ReadonlyArray<HostDataMapOutboundCategory> }) {
  return (
    <div>
      <h3 className="host-data-map__subheading">What leaves this computer</h3>
      <SettingsFactList
        facts={props.categories.map((category) => ({
          label: CATEGORY_LABELS[category.category],
          value: outboundText(category),
        }))}
      />
    </div>
  );
}

/** A path is set in the code face; a place the host could not verify says so. */
function LocationValue(props: { readonly location: HostDataMapLocation }) {
  return props.location.kind === "known" ? (
    <span className="host-data-map__path">{props.location.path}</span>
  ) : (
    UNKNOWN
  );
}

/**
 * Where credentials are kept and how many, with the service names behind a
 * disclosure. Listed inline, nine `app.octant.*` names made the row a wall of
 * identifiers (maintainer request, 2026-11-29).
 */
function CredentialsValue(props: { readonly credentials: HostDataMapCredentials }) {
  const { credentials } = props;
  if (credentials.kind === "unknown") return UNKNOWN;
  const store = credentials.backend === "keychain" ? "Keychain" : "Credential store";
  const count = credentials.entries.length;
  if (count === 0) return store;
  return (
    <OctantCollapsible
      chevron="start"
      chevronSize={12}
      className="host-data-map__credentials"
      summary={`${store} · ${String(count)} ${count === 1 ? "item" : "items"}`}
      summaryClassName="host-data-map__credentials-summary"
    >
      <ul className="host-data-map__credential-list">
        {credentials.entries.map((entry) => (
          <li className="host-data-map__path" key={entry.service}>
            {entry.service}
          </li>
        ))}
      </ul>
    </OctantCollapsible>
  );
}

function outboundText(category: HostDataMapOutboundCategory): string {
  if (category.kind === "unknown") return UNKNOWN;
  return category.leavesMachine
    ? `Leaves this computer. ${category.purpose}`
    : `Does not leave this computer. ${category.purpose}`;
}
