import type { LocalServerListener } from "@octant/contracts";
import { Fragment } from "react";
import { useTheme } from "../../design-system";
import { localServerRow } from "../panes/threadPanesPresentation";
import { ListNote, ListRow } from "../ui/NativeChrome";
import { SITES_COPY } from "./sitesCopy";
import type { ThreadSites } from "./useOpenSite";
import { tShared } from "../language/translate";

/** Whether a row offers Open, on the facts its computer decides by. That computer still judges each one. */
export function mayOpenSite(listener: LocalServerListener): boolean {
  return (
    listener.openAvailable && listener.health === "listening" && listener.startSource === "octant"
  );
}

/** The servers a thread has running on its computer. A tap opens one here. */
export function ThreadServerRows(props: {
  readonly listeners: ReadonlyArray<LocalServerListener>;
  readonly sites: ThreadSites;
}) {
  const { colors } = useTheme();
  const { state, hostLabel, open } = props.sites;
  const offers = props.listeners.some(mayOpenSite);
  return (
    <>
      {props.listeners.map((listener) => {
        const row = localServerRow(listener);
        const id = String(listener.listenerId);
        const here = state.kind !== "none" && String(state.listener.listenerId) === id;
        const opening = here && state.kind === "opening";
        const elsewhere = listener.openAvailable && listener.startSource !== "octant";
        const mayOpen = mayOpenSite(listener);
        const note =
          here && state.kind === "refused"
            ? { text: state.message, tone: colors.danger }
            : elsewhere
              ? { text: SITES_COPY.startedElsewhere(hostLabel), tone: colors.textSecondary }
              : undefined;
        return (
          <Fragment key={id}>
            <ListRow
              {...(mayOpen
                ? {
                    accessibilityLabel: SITES_COPY.openLabel(row.label, hostLabel),
                    accessory: "chevron" as const,
                    onPress: opening ? undefined : () => open(listener),
                    value: opening ? SITES_COPY.opening : SITES_COPY.open,
                  }
                : {})}
              detail={tShared(row.detail)}
              icon="radio-outline"
              label={row.label}
              testID={`mobile-thread-server-${String(listener.port)}`}
            />
            {note === undefined ? null : (
              <ListNote
                testID={`mobile-thread-server-note-${String(listener.port)}`}
                text={note.text}
                tone={note.tone}
              />
            )}
          </Fragment>
        );
      })}
      {offers ? <ListNote text={SITES_COPY.limits} tone={colors.textSecondary} /> : null}
    </>
  );
}
