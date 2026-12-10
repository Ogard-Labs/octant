import { OctantToast } from "../ui/base/OctantToast";
import type { WindowNotice } from "./windowNotice";

/** A notice the desktop drew in this window for a host failure, by its request id. */
export interface HostNotice {
  readonly id: number;
  readonly notice: WindowNotice;
}

/** The most host notices the stack holds; a newer one pushes the oldest out. */
export const HOST_NOTICE_LIMIT = 3;

export function addHostNotice(
  notices: ReadonlyArray<HostNotice>,
  added: HostNotice,
): ReadonlyArray<HostNotice> {
  return [...notices.filter((entry) => entry.id !== added.id), added].slice(-HOST_NOTICE_LIMIT);
}

export function removeHostNotice(
  notices: ReadonlyArray<HostNotice>,
  id: number,
): ReadonlyArray<HostNotice> {
  return notices.some((entry) => entry.id === id)
    ? notices.filter((entry) => entry.id !== id)
    : notices;
}

/**
 * The host's own failures (a restart that failed, a thread that could not be
 * opened from the menu bar) in the window's notice stack. They stay until the
 * person dismisses them: they are a separate list, so the window's single
 * notice slot never replaces one before it is read.
 */
export function HostNotices(props: {
  readonly notices: ReadonlyArray<HostNotice>;
  readonly onDismiss: (id: number) => void;
}) {
  return props.notices.map(({ id, notice }) => (
    <OctantToast
      detail={notice.detail}
      key={id}
      onDismiss={() => props.onDismiss(id)}
      title={notice.title}
      {...(notice.tone === undefined ? {} : { tone: notice.tone })}
    />
  ));
}
