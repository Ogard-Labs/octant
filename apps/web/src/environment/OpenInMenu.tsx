import type { OpenInApplicationId } from "@octant/contracts/shell";
import {
  ChevronDown,
  Code2,
  Folder,
  Hammer,
  SquareTerminal,
  type IconComponent,
} from "../ui/icons";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { OctantHostBridge, OpenInApplicationDescriptor } from "../shell/hostBridge";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantToast } from "../ui/base/OctantToast";
import { cn } from "../ui/shadcn/utils";

export interface OpenInMenuProps {
  readonly active?: boolean;
  readonly applications: ReadonlyArray<OpenInApplicationId>;
  readonly hostBridge?: OctantHostBridge;
  readonly threadId: string;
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
 * Native-only Open in for the active Code checkout, drawn in Environment's
 * Where group: one button that opens the checkout in the application last
 * chosen (else the first in Settings' order), and a chevron listing every
 * detected one. Choosing from the list opens it and makes it the button's.
 */
export function OpenInMenu(props: OpenInMenuProps) {
  const [catalogue, setCatalogue] = useState<ReadonlyArray<OpenInApplicationDescriptor>>([]);
  const [error, setError] = useState<string>();
  const [preferred, setPreferred] = useState(readPreferredApplication);
  const active = props.active !== false;
  const listApplications = props.hostBridge?.listOpenInApplications;

  useEffect(() => {
    if (!active || listApplications === undefined) return;
    let cancelled = false;
    void listApplications().then(
      (next) => {
        if (!cancelled) setCatalogue(next);
      },
      () => {
        if (!cancelled) setError("Open in applications are unavailable.");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [active, listApplications]);

  const visible = useMemo(() => {
    const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
    return props.applications.flatMap((id) => {
      const entry = byId.get(id);
      return entry?.available === true ? [entry] : [];
    });
  }, [catalogue, props.applications]);

  const open = props.hostBridge?.openCodeCheckoutInApplication;
  if (!active || open === undefined) return null;
  const primary = visible.find((entry) => entry.id === preferred) ?? visible[0];
  if (primary === undefined) return null;
  const PrimaryIcon = APPLICATION_ICONS[primary.id];
  const launch = (entry: OpenInApplicationDescriptor) => {
    setError(undefined);
    void open({ threadId: props.threadId, applicationId: entry.id }).catch(() => {
      setError(`Octant could not open ${entry.label}.`);
    });
  };
  return (
    <div
      aria-label="Open checkout in an application"
      className="environment-open-in window-no-drag"
      role="group"
    >
      <OctantButton
        className="environment-open-in__primary"
        onClick={() => launch(primary)}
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
          if (selected === undefined) return;
          rememberPreferredApplication(selected.id);
          setPreferred(selected.id);
          launch(selected);
        }}
        selectionMode="action"
        trigger={<ChevronDown aria-hidden="true" size={14} />}
        triggerClassName={cn(
          octantButtonClassName({ variant: "outline", size: "icon" }),
          "environment-open-in__more",
        )}
        triggerLabel="Open in another application"
        value={primary.id}
      />
      {error === undefined || typeof document === "undefined"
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
          )}
    </div>
  );
}
