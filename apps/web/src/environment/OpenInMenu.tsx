import type { OpenInApplicationId } from "@octant/contracts/shell";
import {
  ChevronDown,
  Code2,
  Folder,
  Hammer,
  SquareTerminal,
  type IconComponent,
} from "../ui/icons";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { OctantHostBridge, OpenInApplicationDescriptor } from "../shell/hostBridge";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantToast } from "../ui/base/OctantToast";
import { cn } from "../ui/shadcn/utils";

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
  vscode: Code2,
  cursor: Code2,
  zed: Code2,
  finder: Folder,
  terminal: SquareTerminal,
  ghostty: SquareTerminal,
  xcode: Hammer,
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
 * so an open that fails after that still needs somewhere to say so: `notice`
 * is that toast, drawn by the caller whether or not the button is shown.
 */
export function useOpenIn(options: OpenInOptions): {
  readonly choices: OpenInChoices | undefined;
  readonly notice: ReactNode;
} {
  const listApplications = options.hostBridge?.listOpenInApplications;
  const [catalogue, setCatalogue] = useState<ReadonlyArray<OpenInApplicationDescriptor>>(() =>
    listApplications === undefined ? [] : (knownCatalogues.get(listApplications) ?? []),
  );
  const [error, setError] = useState<string>();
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
    setError(undefined);
    void open({ threadId, applicationId: entry.id }).catch(() => {
      setError(`Octant could not open ${entry.label}.`);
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
  const notice =
    error === undefined || typeof document === "undefined"
      ? null
      : createPortal(
          <div className="toast-stack">
            <OctantToast
              detail={error}
              leavesAfterMs={6_000}
              onDismiss={() => setError(undefined)}
              title="Could not open application"
              tone="warning"
            />
          </div>,
          document.body,
        );
  return { choices, notice };
}

/**
 * Native-only Open in for the active Code checkout, drawn in Environment's
 * Where group: one button that opens the checkout in the application last
 * chosen (else the first in Settings' order), and a chevron listing every
 * detected one. Choosing from the list opens it and makes it the button's.
 */
export function OpenInMenu(props: { readonly choices: OpenInChoices | undefined }) {
  const choices = props.choices;
  if (choices === undefined) return null;
  const { primary, visible } = choices;
  const PrimaryIcon = APPLICATION_ICONS[primary.id];
  return (
    <div
      aria-label="Open checkout in an application"
      className="environment-open-in window-no-drag"
      role="group"
    >
      <OctantButton
        className="environment-open-in__primary"
        onClick={() => choices.launch(primary)}
        type="button"
        variant="outline"
      >
        <PrimaryIcon aria-hidden="true" size={16} />
        <span className="environment-open-in__label">Open in {primary.label}</span>
      </OctantButton>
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
        trigger={<ChevronDown aria-hidden="true" size={14} />}
        triggerClassName={cn(
          octantButtonClassName({ variant: "outline", size: "icon" }),
          "environment-open-in__more",
        )}
        triggerLabel="Choose the application to open in"
        value={primary.id}
      />
    </div>
  );
}
