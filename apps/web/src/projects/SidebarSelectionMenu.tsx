import { resolveSnoozePresets } from "@octant/domain";
import type { ReactNode } from "react";
import { runAsOneThreadRestBatch } from "../app/threadRestRowActions";
import {
  OctantContextMenuContent,
  OctantContextMenuGroup,
  OctantContextMenuItem,
  OctantContextMenuSeparator,
  OctantContextMenuSub,
  OctantContextMenuSubContent,
  OctantContextMenuSubTrigger,
} from "../ui/base/OctantContextMenu";
import {
  Archive,
  BellRing,
  Check,
  Clock,
  FolderInput,
  Mail,
  MailOpen,
  Pin,
  PinOff,
  RotateCcw,
  type IconComponent,
} from "../ui/icons";
import {
  sidebarSelectionOffers,
  type SidebarSelectionEntry,
  type SidebarSelectionStore,
} from "./sidebarSelection";

function Item(props: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly onClick: () => void;
  readonly destructive?: boolean;
  readonly children?: ReactNode;
}) {
  const Icon = props.icon;
  return (
    <OctantContextMenuItem
      className="thread-row-context-menu__item"
      label={props.label}
      onClick={props.onClick}
      {...(props.destructive === true ? { destructive: true } : {})}
    >
      <span aria-hidden="true" className="thread-row-context-menu__icon">
        <Icon size={16} />
      </span>
      <span className="thread-row-context-menu__item-label">{props.children ?? props.label}</span>
    </OctantContextMenuItem>
  );
}

/** The id a row's own commands take: the one its own menu passes them. */
const commandId = (entry: SidebarSelectionEntry): string =>
  entry.thread.navigationId ?? entry.thread.threadId;

/**
 * The menu on a selection of sidebar rows: what every selected thread allows.
 * Each thread is sent its own row's ordinary command, so the host decides per
 * thread; state changes are gathered into one notice with one Undo. The
 * selection clears once the commands are sent.
 */
export function SidebarSelectionMenu(props: { readonly store: SidebarSelectionStore }) {
  const entries = props.store.selected();
  const offers = sidebarSelectionOffers(entries);
  const each = (send: (entry: SidebarSelectionEntry) => void) => () => {
    for (const entry of entries) send(entry);
    props.store.clear();
  };
  const eachRest = (send: (entry: SidebarSelectionEntry) => void) => () => {
    runAsOneThreadRestBatch(() => {
      for (const entry of entries) send(entry);
    });
    props.store.clear();
  };
  // Grouped and ordered as a single row's menu: placement, then state, then
  // Archive on its own and marked destructive.
  const hasPlacement = offers.pin || offers.unpin || offers.folders !== undefined;
  const hasState =
    offers.markRead ||
    offers.markUnread ||
    offers.settle ||
    offers.reopen ||
    offers.wake ||
    offers.snooze;
  return (
    <OctantContextMenuContent
      aria-label={`Actions for ${String(entries.length)} selected threads`}
      className="thread-row-context-menu"
    >
      {hasPlacement ? (
        <OctantContextMenuGroup>
          {offers.pin ? (
            <Item
              icon={Pin}
              label="Pin"
              onClick={eachRest((e) => e.actions.onPinThread?.(commandId(e), true))}
            />
          ) : null}
          {offers.unpin ? (
            <Item
              icon={PinOff}
              label="Unpin"
              onClick={eachRest((e) => e.actions.onPinThread?.(commandId(e), false))}
            />
          ) : null}
          {offers.folders === undefined ? null : (
            <OctantContextMenuSub>
              <OctantContextMenuSubTrigger
                className="thread-row-context-menu__item"
                label="Move to folder…"
              >
                <span aria-hidden="true" className="thread-row-context-menu__icon">
                  <FolderInput size={16} />
                </span>
                <span className="thread-row-context-menu__item-label">Move to folder…</span>
              </OctantContextMenuSubTrigger>
              <OctantContextMenuSubContent className="thread-row-context-menu">
                <OctantContextMenuGroup>
                  {offers.folders.length === 0 ? (
                    <OctantContextMenuItem
                      className="thread-row-context-menu__item"
                      disabled
                      label="No folders yet"
                    >
                      <span className="thread-row-context-menu__item-label">No folders yet</span>
                    </OctantContextMenuItem>
                  ) : (
                    offers.folders.map((folder) => (
                      <Item
                        icon={FolderInput}
                        key={folder.id}
                        label={folder.name}
                        onClick={each((e) =>
                          e.actions.folderMove?.onAssignFolder(commandId(e), folder.id),
                        )}
                      />
                    ))
                  )}
                </OctantContextMenuGroup>
              </OctantContextMenuSubContent>
            </OctantContextMenuSub>
          )}
        </OctantContextMenuGroup>
      ) : null}
      {hasPlacement && hasState ? <OctantContextMenuSeparator /> : null}
      {hasState ? (
        <OctantContextMenuGroup>
          {offers.markRead ? (
            <Item
              icon={MailOpen}
              label="Mark as read"
              onClick={each((e) => e.actions.onMarkThreadRead?.(commandId(e)))}
            />
          ) : null}
          {offers.markUnread ? (
            <Item
              icon={Mail}
              label="Mark as unread"
              onClick={each((e) => e.actions.onMarkThreadUnread?.(commandId(e)))}
            />
          ) : null}
          {offers.settle ? (
            <Item
              icon={Check}
              label="Settle"
              onClick={eachRest((e) => e.actions.onCompleteThread?.(commandId(e)))}
            />
          ) : null}
          {offers.reopen ? (
            <Item
              icon={RotateCcw}
              label={offers.reopenLabel}
              onClick={eachRest((e) => e.actions.onReopenThread?.(commandId(e)))}
            />
          ) : null}
          {offers.wake ? (
            <Item
              icon={RotateCcw}
              label="Wake"
              onClick={eachRest((e) => e.actions.onWakeThread?.(commandId(e)))}
            />
          ) : null}
          {offers.snooze ? (
            <OctantContextMenuSub>
              <OctantContextMenuSubTrigger className="thread-row-context-menu__item" label="Snooze">
                <span aria-hidden="true" className="thread-row-context-menu__icon">
                  <Clock size={16} />
                </span>
                <span className="thread-row-context-menu__item-label">Snooze</span>
              </OctantContextMenuSubTrigger>
              <OctantContextMenuSubContent className="thread-row-context-menu">
                {resolveSnoozePresets(new Date()).map((preset) => (
                  <Item
                    icon={BellRing}
                    key={preset.id}
                    label={preset.label}
                    onClick={eachRest((e) =>
                      e.actions.onSnoozeThread?.(commandId(e), preset.until),
                    )}
                  >
                    <span className="thread-row-context-menu__snooze-label">{preset.label}</span>
                    <span className="thread-row-context-menu__snooze-when">{preset.whenLabel}</span>
                  </Item>
                ))}
              </OctantContextMenuSubContent>
            </OctantContextMenuSub>
          ) : null}
        </OctantContextMenuGroup>
      ) : null}
      {offers.archive ? (
        <>
          {hasPlacement || hasState ? <OctantContextMenuSeparator /> : null}
          <Item
            destructive
            icon={Archive}
            label="Archive"
            onClick={each((e) => e.actions.onArchiveThread?.(commandId(e)))}
          />
        </>
      ) : null}
    </OctantContextMenuContent>
  );
}
