import {
  connectLibraryArtifactName,
  connectLibraryDeletionAsks,
  connectLibraryDeletionWords,
  connectLibraryNothingListed,
  connectLibraryOtherRoom,
  connectLibraryVersionsWords,
  type ConnectLibraryTone,
} from "@octant/client-runtime/connect-library-words";
import type { ConnectLibraryHostRoom } from "@octant/contracts/connect-library-host";
import { useEffect, useEffectEvent, useId, useRef, useState, type RefObject } from "react";
import { SettingsCompactRow, SettingsSkeletonRows } from "../settings/primitives";
import { OctantAlert, type OctantAlertProps } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { formatBytes } from "../ui/formatBytes";
import { Trash2 } from "../ui/icons";
import type { ConnectLibrary } from "./useConnectLibrary";
import "./connect-room.css";

type Artifact = ConnectLibraryHostRoom["artifacts"][number];

const SHOWN_AT_ONCE = 50;
/** A list that is seen as a whole needs no field to search it. */
const SEARCHED_FROM = 10;

const TONES = {
  well: "success",
  going: "neutral",
  held: "warning",
} as const satisfies Readonly<Record<ConnectLibraryTone, OctantAlertProps["tone"]>>;

/**
 * Which artifacts take up how much of the room on Octant Connect, and the way
 * to delete one from there. This computer works the list out, since the
 * service knows no names. Rules: docs/design/connect-allowances.md, "Making
 * room".
 */
export function ConnectRoomDialog(props: {
  readonly library: ConnectLibrary;
  readonly restoreFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const { library, onClose } = props;
  const { busy, run, status } = library;
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const isClosed = useRef(false);
  const [room, setRoom] = useState<ConnectLibraryHostRoom>();
  const [refused, setRefused] = useState<string>();
  const [said, setSaid] = useState<ReturnType<typeof connectLibraryDeletionWords>>();
  const [asks, setAsks] = useState<Artifact>();
  const [filter, setFilter] = useState("");
  const [most, setMost] = useState(SHOWN_AT_ONCE);
  // Kept from when the person begins to type, so the dialog does not shrink under the field.
  const [height, setHeight] = useState<number>();

  /** `because` is what the person was told just now, which the list as it is now belongs to. */
  const read = async (because?: string) => {
    const outcome = await run({ kind: "list-room" });
    if (isClosed.current) return;
    setRefused(because ?? outcome.refused);
    if (outcome.room !== undefined) setRoom(outcome.room);
  };
  const readFirst = useEffectEvent(read);
  useEffect(() => {
    isClosed.current = false;
    void readFirst();
    return () => {
      isClosed.current = true;
    };
  }, []);

  const artifacts = room?.artifacts ?? [];
  const query = filter.trim().toLowerCase();
  const found = artifacts.filter((artifact) =>
    connectLibraryArtifactName(artifact).toLowerCase().includes(query),
  );
  const shown = found.slice(0, most);
  const rest = room === undefined ? [] : connectLibraryOtherRoom(room);

  const erase = async (artifact: Artifact) => {
    setSaid(undefined);
    setRefused(undefined);
    const { canvasId, mark } = artifact;
    const outcome = await run({ kind: "delete-artifact", canvasId, mark });
    if (isClosed.current) return;
    if (outcome.refused !== undefined) {
      setRefused(outcome.refused);
      return await read(outcome.refused);
    }
    const { deletion } = outcome;
    if (deletion !== undefined) setSaid(connectLibraryDeletionWords(deletion, artifact));
    if (deletion !== "partly") {
      setRoom(
        (now) => now && { ...now, artifacts: now.artifacts.filter((each) => each !== artifact) },
      );
    }
    // What was pressed is gone with its row, so the keyboard goes on from the title.
    title.current?.focus();
    await read();
  };

  const space = status?.space;
  return (
    <OctantDialog
      className="connect-room"
      describedBy={`${id}-about`}
      label="What takes room"
      labelledBy={`${id}-title`}
      onClose={onClose}
      open
      restoreFocus={props.restoreFocus}
    >
      <div>
        {/* Nothing here is answered, so the close mark stands at the end of the title. */}
        <OctantDialogHeader
          description={
            space === undefined
              ? "Your artifacts on Octant Connect, with every version and what they show."
              : `${formatBytes(space.bytes)} of ${formatBytes(space.mostBytes)} on Octant Connect, with every version and what they show.`
          }
          descriptionId={`${id}-about`}
          onClose={onClose}
          title="What takes room"
          titleId={`${id}-title`}
          titleRef={title}
        />
        <div aria-live="polite" className="connect-room__said">
          {said === undefined ? null : (
            <OctantAlert tone={TONES[said.tone]}>{said.detail}</OctantAlert>
          )}
          {refused === undefined ? null : (
            <OctantAlert
              {...(room === undefined ? { onRetry: () => void read(), retryDisabled: busy } : {})}
              tone="danger"
            >
              {refused}
            </OctantAlert>
          )}
        </div>
      </div>
      {room === undefined ? (
        refused === undefined ? (
          <SettingsSkeletonRows label="Asking Octant Connect" rows={3} />
        ) : null
      ) : (
        <>
          {artifacts.length < SEARCHED_FROM ? null : (
            <OctantInput
              aria-label="Search artifacts"
              onChange={(event) => {
                if (query === "") setHeight(list.current?.offsetHeight);
                setFilter(event.currentTarget.value);
                setMost(SHOWN_AT_ONCE);
              }}
              placeholder="Search artifacts"
              type="search"
              value={filter}
            />
          )}
          <div
            className="connect-room__list"
            ref={list}
            style={query === "" || height === undefined ? undefined : { minHeight: height }}
          >
            {artifacts.length === 0 ? (
              <p role="status">{connectLibraryNothingListed(room)}</p>
            ) : shown.length === 0 ? (
              <p role="status">
                No artifacts match.{" "}
                <OctantButton onClick={() => setFilter("")} type="button" variant="link">
                  Clear search
                </OctantButton>
              </p>
            ) : (
              shown.map((artifact) => {
                const name = connectLibraryArtifactName(artifact);
                return (
                  <SettingsCompactRow
                    key={artifact.canvasId}
                    label={name}
                    meta={connectLibraryVersionsWords(artifact)}
                  >
                    <span className="connect-room__size">{formatBytes(artifact.bytes)}</span>
                    <OctantIconButton
                      aria-haspopup="dialog"
                      disabled={busy}
                      label={`Delete ${name} from Octant Connect…`}
                      onClick={() => setAsks(artifact)}
                      size="icon-sm"
                      title="Delete from Octant Connect…"
                      type="button"
                    >
                      <Trash2 aria-hidden="true" size={16} />
                    </OctantIconButton>
                  </SettingsCompactRow>
                );
              })
            )}
            {found.length <= shown.length ? null : (
              <OctantButton
                onClick={() => setMost(most + SHOWN_AT_ONCE)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Show more
              </OctantButton>
            )}
          </div>
          {rest.length === 0 ? null : (
            <dl className="connect-room__rest">
              {rest.map(({ bytes, label }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{formatBytes(bytes)}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
      {asks === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Delete from Octant Connect"
          destructive
          onCancel={() => setAsks(undefined)}
          onConfirm={() => {
            setAsks(undefined);
            void erase(asks);
          }}
          title={connectLibraryDeletionAsks(asks).title}
        >
          {connectLibraryDeletionAsks(asks).detail}
        </OctantConfirmDialog>
      )}
    </OctantDialog>
  );
}
