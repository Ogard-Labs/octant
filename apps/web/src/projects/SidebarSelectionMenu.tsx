import { snoozeRow } from "./threadRowRest";
import { ThreadSnoozeSubmenu } from "./ThreadSnoozeSubmenu";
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
  CircleCheck,
  FolderInput,
  FolderPlus,
  Mail,
  MailOpen,
  Network,
  Pin,
  PinOff,
  RotateCcw,
  Undo2,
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
      <span className="thread-row-context-menu__item-label">{props.label}</span>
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
  const threads = offers.grouping?.map(({ thread }) => thread);
  const groups = offers.grouping?.[0]?.groups;
  const together = (send: () => void) => () => {
    send();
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
  const hasPlacement = offers.pin || offers.unpin || threads !== undefined;
  const hasState =
    offers.markRead ||
    offers.markUnread ||
    offers.settle ||
    offers.reopen ||
    offers.wake ||
    offers.snooze;
  const hasDirection = offers.coordinate || offers.handBack;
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
              label="Pin to sidebar"
              onClick={eachRest((e) => e.actions.onPinThread?.(commandId(e), true))}
            />
          ) : null}
          {offers.unpin ? (
            <Item
              icon={PinOff}
              label="Unpin from sidebar"
              onClick={eachRest((e) => e.actions.onPinThread?.(commandId(e), false))}
            />
          ) : null}
          {groups === undefined || threads === undefined ? null : (
            <OctantContextMenuSub>
              <OctantContextMenuSubTrigger
                className="thread-row-context-menu__item"
                label="Move to group…"
              >
                <span aria-hidden="true" className="thread-row-context-menu__icon">
                  <FolderInput size={16} />
                </span>
                <span className="thread-row-context-menu__item-label">Move to group…</span>
              </OctantContextMenuSubTrigger>
              <OctantContextMenuSubContent className="thread-row-context-menu">
                <OctantContextMenuGroup>
                  {groups.groups.map((group) => (
                    <Item
                      icon={FolderInput}
                      key={group.id}
                      label={group.name}
                      onClick={together(() => void groups.fileThreads(threads, group.id))}
                    />
                  ))}
                  <Item
                    icon={FolderPlus}
                    label="New group"
                    onClick={together(() => void groups.groupThreads(threads))}
                  />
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
              icon={CircleCheck}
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
              icon={BellRing}
              label="Wake"
              onClick={eachRest((e) => e.actions.onWakeThread?.(commandId(e)))}
            />
          ) : null}
          {offers.snooze ? (
            <ThreadSnoozeSubmenu
              title={`${String(entries.length)} selected threads`}
              onSnooze={(until) => eachRest((e) => snoozeRow(e.thread, e.actions, until))()}
            />
          ) : null}
        </OctantContextMenuGroup>
      ) : null}
      {hasDirection ? (
        <>
          {hasPlacement || hasState ? <OctantContextMenuSeparator /> : null}
          <OctantContextMenuGroup>
            {offers.coordinate ? (
              <Item
                icon={Network}
                label="Coordinate…"
                onClick={together(() =>
                  entries[0]?.actions.onCoordinateThreads?.(entries.map(commandId)),
                )}
              />
            ) : null}
            {offers.handBack ? (
              <Item
                icon={Undo2}
                label="Hand back"
                onClick={together(() =>
                  entries[0]?.actions.onHandBackThreads?.(entries.map(commandId)),
                )}
              />
            ) : null}
          </OctantContextMenuGroup>
        </>
      ) : null}
      {offers.archive ? (
        <>
          {hasPlacement || hasState || hasDirection ? <OctantContextMenuSeparator /> : null}
          <Item
            icon={Archive}
            label="Archive"
            onClick={eachRest((e) => e.actions.onArchiveThread?.(commandId(e)))}
          />
        </>
      ) : null}
    </OctantContextMenuContent>
  );
}
