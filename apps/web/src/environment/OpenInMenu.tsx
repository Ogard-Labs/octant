import type { OpenInApplicationId } from "@octant/contracts/shell";
import { ChevronDown, Code, Folder, Wrench, Terminal, type IconComponent } from "../ui/icons";
import { useContext, useEffect, useMemo, useState } from "react";
import type { OctantHostBridge, OpenInApplicationDescriptor } from "../shell/hostBridge";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { WindowNoticeContext } from "../shell/windowNotice";

export interface OpenInOptions {
  /** False where no folder on this computer can be opened: the list is not even read. */
  readonly active?: boolean;
  readonly applications: ReadonlyArray<OpenInApplicationId>;
  readonly hostBridge?: OctantHostBridge;
  readonly threadId: string;
}

/** What the Open in buttons draw: the detected applications and the one the first button opens. */
export interface OpenInChoices {
  readonly visible: ReadonlyArray<OpenInApplicationDescriptor>;
  readonly primary: OpenInApplicationDescriptor;
  readonly launch: (entry: OpenInApplicationDescriptor) => void;
  readonly choose: (entry: OpenInApplicationDescriptor) => void;
}

export interface OpenInState {
  readonly choices: OpenInChoices | undefined;
  /** The desktop app has not answered yet, so the row offers nothing in its place. */
  readonly reading: boolean;
}

/** Octant's own glyphs, for an application whose icon the desktop app could not read. */
const APPLICATION_ICONS: Readonly<Record<OpenInApplicationId, IconComponent>> = {
  vscode: Code,
  cursor: Code,
  zed: Code,
  finder: Folder,
  terminal: Terminal,
  ghostty: Terminal,
  xcode: Wrench,
};

const PREFERRED_STORAGE_KEY = "octant.openIn.preferred.v1";

/**
 * The last catalogue each host answered. Environment draws Open in only while
 * it is open, and a thread switch mounts a new Environment: starting from the
 * last answer keeps the buttons in place on the first frame.
 */
const knownCatalogues = new WeakMap<object, ReadonlyArray<OpenInApplicationDescriptor>>();

/** The application last chosen from the menu, which the button then offers first. */
function readPreferredApplication(): string | undefined {
  try {
    return localStorage.getItem(PREFERRED_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function rememberPreferredApplication(id: OpenInApplicationId): void {
  try {
    localStorage.setItem(PREFERRED_STORAGE_KEY, id);
  } catch {
    // A convenience preference must not stop the application opening when storage is unavailable.
  }
}

/**
 * Open in's state, held by a component that stays mounted while the thread is
 * in view. The buttons live in Environment and go when Environment closes,
 * so a failed open is said in the window's notice stack, which outlives them.
 */
export function useOpenIn(options: OpenInOptions): OpenInState {
  const listApplications = options.hostBridge?.listOpenInApplications;
  const [catalogue, setCatalogue] = useState<
    ReadonlyArray<OpenInApplicationDescriptor> | undefined
  >(() => (listApplications === undefined ? undefined : knownCatalogues.get(listApplications)));
  const say = useContext(WindowNoticeContext);
  const [preferred, setPreferred] = useState(readPreferredApplication);
  const active = options.active !== false;

  useEffect(() => {
    if (!active || listApplications === undefined) return;
    let cancelled = false;
    // A host that cannot list its applications shows no Open in; Settings'
    // Open in applications page is where that failure is explained.
    void listApplications().then(
      (next) => {
        knownCatalogues.set(listApplications, next);
        if (!cancelled) setCatalogue(next);
      },
      () => {
        if (!cancelled) setCatalogue((current) => current ?? []);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [active, listApplications]);

  const visible = useMemo(() => {
    const byId = new Map((catalogue ?? []).map((entry) => [entry.id, entry]));
    return options.applications.flatMap((id) => {
      const entry = byId.get(id);
      return entry?.available === true ? [entry] : [];
    });
  }, [catalogue, options.applications]);

  const open = options.hostBridge?.openCodeCheckoutInApplication;
  const primary = visible.find((entry) => entry.id === preferred) ?? visible[0];
  const threadId = options.threadId;
  const launch = (entry: OpenInApplicationDescriptor) => {
    if (open === undefined) return;
    void open({ threadId, applicationId: entry.id }).catch(() => {
      say?.({
        title: "Could not open application",
        detail: `Octant could not open ${entry.label}.`,
        tone: "warning",
      });
    });
  };
  const offered = active && open !== undefined && listApplications !== undefined;
  const choices =
    !offered || primary === undefined
      ? undefined
      : {
          visible,
          primary,
          launch,
          choose: (entry: OpenInApplicationDescriptor) => {
            rememberPreferredApplication(entry.id);
            setPreferred(entry.id);
            launch(entry);
          },
        };
  return { choices, reading: offered && catalogue === undefined };
}

/**
 * The application's own icon, as the desktop app read it from the installed
 * application, else Octant's glyph for that kind of application.
 */
function ApplicationIcon(props: { readonly entry: OpenInApplicationDescriptor }) {
  const { entry } = props;
  if (entry.icon !== undefined) {
    return (
      <img
        alt=""
        className="environment-application-icon"
        draggable={false}
        height={22}
        src={entry.icon}
        width={22}
      />
    );
  }
  const Icon = APPLICATION_ICONS[entry.id];
  return <Icon aria-hidden="true" size={16} />;
}

/**
 * Open in, at the end of the computer's row: one control in two halves. The
 * first opens the checkout in the application last chosen (else the first in
 * Settings' order) and the chevron lists every detected one. Choosing from the list opens it and
 * makes it the button's. With one application there is nothing to choose, so
 * the chevron is left out. Only an application's id leaves the window; the
 * desktop app and the host decide which program and which folder that means.
 */
export function OpenInButtons(props: { readonly choices: OpenInChoices }) {
  const { choices } = props;
  const { primary, visible } = choices;
  const name = `Open in ${primary.label}`;
  return (
    <div className="environment-item__actions" data-ends="face">
      <div
        aria-label="Open checkout in an application"
        className="environment-open-in"
        role="group"
      >
        <OctantTooltip align="end" label={name}>
          <OctantIconButton label={name} onClick={() => choices.launch(primary)} title="">
            <ApplicationIcon entry={primary} />
          </OctantIconButton>
        </OctantTooltip>
        {visible.length < 2 ? null : (
          <OctantMenu
            align="end"
            items={visible.map((entry) => ({
              icon: <ApplicationIcon entry={entry} />,
              label: entry.label,
              value: entry.id,
            }))}
            onValueChange={(value) => {
              const selected = visible.find((entry) => entry.id === value);
              if (selected !== undefined) choices.choose(selected);
            }}
            selectionMode="action"
            trigger={<ChevronDown aria-hidden="true" size={12} />}
            triggerClassName="environment-menu-trigger"
            triggerLabel="Choose the application to open in"
            triggerTooltip="Choose the application to open in"
            value={primary.id}
          />
        )}
      </div>
    </div>
  );
}
