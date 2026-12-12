import type { OpenInApplicationId } from "@octant/contracts/shell";
import { ChevronDown, Code, Folder, Wrench, Terminal, type IconComponent } from "../ui/icons";
import { useContext, useEffect, useMemo, useState } from "react";
import type { OctantHostBridge, OpenInApplicationDescriptor } from "../shell/hostBridge";
import { OctantMenu } from "../ui/base/OctantMenu";
import { WindowNoticeContext } from "../shell/windowNotice";
import { EnvironmentRow } from "./EnvironmentGroup";

export interface OpenInOptions {
  readonly active?: boolean;
  readonly applications: ReadonlyArray<OpenInApplicationId>;
  readonly hostBridge?: OctantHostBridge;
  readonly threadId: string;
}

/** What the Open in button draws: the detected applications and the one its label opens. */
export interface OpenInChoices {
  readonly visible: ReadonlyArray<OpenInApplicationDescriptor>;
  readonly primary: OpenInApplicationDescriptor;
  readonly launch: (entry: OpenInApplicationDescriptor) => void;
  readonly choose: (entry: OpenInApplicationDescriptor) => void;
}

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
 * last answer keeps the button in place on the first frame instead of pushing
 * the Project row down when the host replies.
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
 * in view. The button lives in Environment and goes when Environment closes,
 * so a failed open is said in the window's notice stack, which outlives it.
 */
export function useOpenIn(options: OpenInOptions): {
  readonly choices: OpenInChoices | undefined;
} {
  const listApplications = options.hostBridge?.listOpenInApplications;
  const [catalogue, setCatalogue] = useState<ReadonlyArray<OpenInApplicationDescriptor>>(() =>
    listApplications === undefined ? [] : (knownCatalogues.get(listApplications) ?? []),
  );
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
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [active, listApplications]);

  const visible = useMemo(() => {
    const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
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
  const choices =
    !active || open === undefined || primary === undefined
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
  return { choices };
}

/**
 * Native-only Open in for the active Code checkout, drawn in Environment's
 * Workspace group as a row of the list: its label opens the checkout in the
 * application last chosen (else the first in Settings' order), and the chevron
 * at its end, the one control that opens a menu, lists every detected one.
 * Choosing from the list opens it and makes it the row's.
 */
export function OpenInMenu(props: { readonly choices: OpenInChoices | undefined }) {
  const choices = props.choices;
  if (choices === undefined) return null;
  const { primary, visible } = choices;
  return (
    <div
      aria-label="Open checkout in an application"
      className="environment-open-in window-no-drag"
      role="group"
    >
      <EnvironmentRow
        icon={APPLICATION_ICONS[primary.id]}
        label={`Open in ${primary.label}`}
        onClick={() => choices.launch(primary)}
      />
      <OctantMenu
        items={visible.map((entry) => {
          const Icon = APPLICATION_ICONS[entry.id];
          return {
            icon: <Icon aria-hidden="true" size={16} />,
            label: entry.label,
            value: entry.id,
          };
        })}
        onValueChange={(value) => {
          const selected = visible.find((entry) => entry.id === value);
          if (selected !== undefined) choices.choose(selected);
        }}
        selectionMode="action"
        trigger={<ChevronDown aria-hidden="true" size={12} />}
        triggerClassName="environment-menu-trigger environment-open-in__menu"
        triggerLabel="Choose the application to open in"
        value={primary.id}
      />
    </div>
  );
}
