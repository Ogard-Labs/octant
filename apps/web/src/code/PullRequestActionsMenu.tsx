import type { CodeThreadId, OctantMode, ThreadBoardPullRequestIdentity } from "@octant/contracts";
import {
  cloneElement,
  createContext,
  useContext,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  OctantContextMenuContent,
  OctantContextMenuItem,
  OctantContextMenuRoot,
  OctantContextMenuSeparator,
  OctantContextMenuTrigger,
} from "../ui/base/OctantContextMenu";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { AppWindow, ExternalLink, Globe, Link, Ellipsis, PanelRight, Unplug } from "../ui/icons";
import type { CodeThreadRestOutcome } from "./useCodeController";

/**
 * A pull request as the window names it. `forge` is set for a GitLab merge
 * request, which Octant reads but cannot open as a tab, in a browser or as a
 * link yet; the journaled tab identity stays GitHub's.
 */
export type PullRequestIdentity = ThreadBoardPullRequestIdentity & {
  readonly forge?: "gitlab" | undefined;
};

/**
 * The one set of destinations and actions every pull request reference shares:
 * Environment, the thread header chip, the sidebar hover card, Home, the Pull
 * requests list, and thread text. Provided once by the shell so every surface
 * speaks the same order and never drills six callbacks through the tree.
 */
export interface PullRequestActions {
  readonly activeMode: OctantMode;
  readonly openInSidePanel: (identity: PullRequestIdentity, title?: string) => void;
  readonly openAsTab: (
    identity: PullRequestIdentity,
    title?: string,
    threadId?: CodeThreadId,
  ) => void;
  /** Absent in Chat, where Octant's Browser surface does not exist. */
  readonly openInBrowser?:
    | ((identity: PullRequestIdentity, threadId?: CodeThreadId) => void)
    | undefined;
  readonly openInSystemBrowser: (identity: PullRequestIdentity) => void;
  readonly copyLink: (identity: PullRequestIdentity) => void;
  /**
   * The pull request's address on its Project's host, or undefined while that
   * host is not known; the browser and copy entries are offered only with one.
   */
  readonly addressOf: (identity: PullRequestIdentity) => string | undefined;
  readonly unlinkFromThread?:
    | ((threadId: CodeThreadId, identity: PullRequestIdentity) => Promise<CodeThreadRestOutcome>)
    | undefined;
}

export const PullRequestActionsContext = createContext<PullRequestActions | undefined>(undefined);

export function usePullRequestActions(): PullRequestActions | undefined {
  return useContext(PullRequestActionsContext);
}

export interface PullRequestMenuItemSpec {
  readonly value: "side-panel" | "tab" | "browser" | "system-browser" | "copy" | "unlink";
  readonly label: string;
  readonly icon: ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface PullRequestMenuTarget {
  readonly pullRequest: PullRequestIdentity;
  readonly title?: string | undefined;
  readonly threadId?: CodeThreadId | undefined;
  readonly linkedToThread?: boolean | undefined;
  /** Omits Open in side panel when the menu already sits on the side-panel page. */
  readonly omitOpenInSidePanel?: boolean | undefined;
  /** Omits Open as a tab when the menu already sits on a full tab page. */
  readonly omitOpenAsTab?: boolean | undefined;
  /** Explicit unlink handler when the caller already bound the thread (e.g. PR page). */
  readonly onUnlink?: (() => Promise<CodeThreadRestOutcome>) | undefined;
  readonly onUnlinked?: ((outcome: CodeThreadRestOutcome) => void) | undefined;
}

export function buildPullRequestMenuSections(
  actions: PullRequestActions,
  target: PullRequestMenuTarget,
): {
  readonly primary: ReadonlyArray<PullRequestMenuItemSpec>;
  readonly secondary: ReadonlyArray<PullRequestMenuItemSpec>;
} {
  const { pullRequest, title, threadId } = target;
  const hasUrl = actions.addressOf(pullRequest) !== undefined;
  const browserDisabled = actions.activeMode === "chat" || actions.openInBrowser === undefined;
  const primary: PullRequestMenuItemSpec[] = [];
  if (target.omitOpenInSidePanel !== true) {
    primary.push({
      value: "side-panel",
      label: "Open in side panel",
      icon: <PanelRight aria-hidden="true" size={16} />,
      onSelect: () => actions.openInSidePanel(pullRequest, title),
    });
  }
  // A GitLab merge request opens only in the side panel: no tab, browser or
  // link destination is offered for it.
  const gitlab = pullRequest.forge !== undefined;
  if (target.omitOpenAsTab !== true && !gitlab) {
    primary.push({
      value: "tab",
      label: "Open as a tab",
      icon: <AppWindow aria-hidden="true" size={16} />,
      onSelect: () => actions.openAsTab(pullRequest, title, threadId),
    });
  }
  if (gitlab) return { primary, secondary: [] };
  primary.push({
    value: "browser",
    label: "Open in Browser",
    icon: <Globe aria-hidden="true" size={16} />,
    disabled: browserDisabled || !hasUrl,
    onSelect: () => {
      if (!browserDisabled && hasUrl) actions.openInBrowser?.(pullRequest, threadId);
    },
  });
  primary.push({
    value: "system-browser",
    label: "Open in system browser",
    icon: <ExternalLink aria-hidden="true" size={16} />,
    disabled: !hasUrl,
    onSelect: () => {
      if (hasUrl) actions.openInSystemBrowser(pullRequest);
    },
  });

  const secondary: PullRequestMenuItemSpec[] = [
    {
      value: "copy",
      label: "Copy link",
      icon: <Link aria-hidden="true" size={16} />,
      disabled: !hasUrl,
      onSelect: () => {
        if (hasUrl) actions.copyLink(pullRequest);
      },
    },
  ];
  const explicitUnlink = target.onUnlink;
  const contextUnlink =
    target.linkedToThread === true && threadId !== undefined ? actions.unlinkFromThread : undefined;
  if (explicitUnlink !== undefined || contextUnlink !== undefined) {
    secondary.push({
      value: "unlink",
      label: "Unlink from thread",
      icon: <Unplug aria-hidden="true" size={16} />,
      onSelect: () => {
        const promise =
          explicitUnlink !== undefined
            ? explicitUnlink()
            : threadId !== undefined && contextUnlink !== undefined
              ? contextUnlink(threadId, pullRequest)
              : undefined;
        if (promise !== undefined && target.onUnlinked !== undefined) {
          void promise.then((outcome) => target.onUnlinked?.(outcome));
        }
      },
    });
  }
  return { primary, secondary };
}

export interface PullRequestContextMenuProps extends PullRequestMenuTarget {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly render?: ReactElement | undefined;
  /** Stops the contextmenu event from reaching an outer surface menu (such as a pane header). */
  readonly stopPropagation?: boolean | undefined;
}

/**
 * Right-click menu for any pull request row, chip, or mention. Uses the shared
 * menu primitive rather than a native OS menu so it behaves identically on
 * desktop and remote browsers.
 */
export function PullRequestContextMenu(props: PullRequestContextMenuProps) {
  const actions = usePullRequestActions();
  const [open, setOpen] = useState(false);
  if (actions === undefined) {
    return props.render === undefined ? (
      <>{props.children}</>
    ) : (
      cloneElement(props.render, undefined, props.children)
    );
  }
  const { primary, secondary } = buildPullRequestMenuSections(actions, props);
  const triggerProps = {
    "aria-expanded": open,
    className:
      props.className === undefined ? "window-no-drag" : `${props.className} window-no-drag`,
    ...(props.render === undefined ? {} : { render: props.render }),
    ...(props.stopPropagation === true
      ? {
          onContextMenu: (event: React.MouseEvent) => {
            event.stopPropagation();
          },
        }
      : {}),
  };
  return (
    <OctantContextMenuRoot onOpenChange={setOpen}>
      <OctantContextMenuTrigger {...triggerProps}>{props.children}</OctantContextMenuTrigger>
      <OctantContextMenuContent>
        {primary.map((item) => (
          <OctantContextMenuItem
            closeOnClick
            {...(item.disabled === true ? { disabled: true } : {})}
            key={item.value}
            label={item.label}
            onClick={() => {
              if (item.disabled !== true) item.onSelect();
            }}
          >
            <span
              aria-hidden="true"
              className="inline-flex size-(--oct-icon-md) shrink-0 items-center justify-center"
            >
              {item.icon}
            </span>
            <span className="truncate">{item.label}</span>
          </OctantContextMenuItem>
        ))}
        {secondary.length === 0 ? null : <OctantContextMenuSeparator />}
        {secondary.map((item) => (
          <OctantContextMenuItem
            closeOnClick
            {...(item.disabled === true ? { disabled: true } : {})}
            key={item.value}
            label={item.label}
            onClick={() => {
              if (item.disabled !== true) item.onSelect();
            }}
          >
            <span
              aria-hidden="true"
              className="inline-flex size-(--oct-icon-md) shrink-0 items-center justify-center"
            >
              {item.icon}
            </span>
            <span className="truncate">{item.label}</span>
          </OctantContextMenuItem>
        ))}
      </OctantContextMenuContent>
    </OctantContextMenuRoot>
  );
}

export interface PullRequestMoreMenuProps extends PullRequestMenuTarget {
  readonly triggerLabel: string;
  readonly triggerClassName?: string | undefined;
  readonly trigger?: ReactNode | undefined;
  /** Extra actions appended at the end (such as Close/Reopen on the pull request page). */
  readonly extraItems?: ReactNode | undefined;
}

/**
 * The keyboard-reachable `…` menu for any pull request row or page header,
 * offering the exact same destinations and order as the right-click menu.
 */
export function PullRequestMoreMenu(props: PullRequestMoreMenuProps) {
  const actions = usePullRequestActions();
  if (actions === undefined) return null;
  const { primary, secondary } = buildPullRequestMenuSections(actions, props);
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        aria-label={props.triggerLabel}
        className={
          props.triggerClassName === undefined
            ? "octant-menu__trigger window-no-drag"
            : `${props.triggerClassName} window-no-drag`
        }
      >
        {props.trigger ?? <Ellipsis aria-hidden="true" size={16} />}
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end">
          <OctantMenuPopup aria-label={props.triggerLabel} className="min-w-[13rem] window-no-drag">
            {primary.map((item) => (
              <OctantMenuItem
                {...(item.disabled === true ? { disabled: true } : {})}
                key={item.value}
                onClick={() => {
                  if (item.disabled !== true) item.onSelect();
                }}
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-(--oct-icon-md) shrink-0 items-center justify-center"
                >
                  {item.icon}
                </span>
                <span className="truncate">{item.label}</span>
              </OctantMenuItem>
            ))}
            {secondary.length === 0 ? null : <OctantMenuSeparator />}
            {secondary.map((item) => (
              <OctantMenuItem
                {...(item.disabled === true ? { disabled: true } : {})}
                key={item.value}
                onClick={() => {
                  if (item.disabled !== true) item.onSelect();
                }}
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-(--oct-icon-md) shrink-0 items-center justify-center"
                >
                  {item.icon}
                </span>
                <span className="truncate">{item.label}</span>
              </OctantMenuItem>
            ))}
            {props.extraItems === undefined ? null : (
              <>
                <OctantMenuSeparator />
                {props.extraItems}
              </>
            )}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
