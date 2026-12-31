import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CheckoutThreadClient } from "@octant/client-runtime";
import type {
  CodeProjectPullRequestRow,
  ProjectId,
  ThreadBoardPullRequestIdentity,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import { parseLinkedPullRequestReference } from "@octant/domain/tracker-issue-write-policy";
import { pullRequestRowStateMark, pullRequestStateMark } from "../checkout/pullRequestState";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";

/** The most pull requests the search offers at once; more typing narrows it. */
const MOST_OFFERED = 5;

export interface PullRequestLinking {
  readonly projectId: ProjectId;
  /** `owner/repo` that `#12` stands for; absent where the thread has none. */
  readonly repository?: string | undefined;
  /** The Project's GitHub host, so an address elsewhere is not read as here. */
  readonly host?: string | undefined;
  /** The cached list, and the one read a link asks for when the list lacks it. */
  readonly client: Pick<
    CheckoutThreadClient,
    "queryProjectPullRequests" | "refreshProjectPullRequestDetail"
  >;
  /** Links one pull request; answers the refusal to show, or undefined once linked. */
  readonly onLink: (identity: ThreadBoardPullRequestIdentity) => Promise<string | undefined>;
  readonly onUnlink: (identity: ThreadBoardPullRequestIdentity) => Promise<string | undefined>;
}

export interface LinkedPullRequestsDialogProps {
  readonly linking: PullRequestLinking;
  /** The thread's pull requests as its lists show them. */
  readonly listed: ThreadBoardPullRequestSummaries["items"];
  readonly onClose: () => void;
}

function keyOf(identity: ThreadBoardPullRequestIdentity): string {
  return `${identity.repositoryOwner}/${identity.repositoryName}#${String(identity.number)}`.toLowerCase();
}

function identityOf(row: CodeProjectPullRequestRow): ThreadBoardPullRequestIdentity {
  return {
    projectId: row.projectId,
    repositoryOwner: row.repositoryOwner,
    repositoryName: row.repositoryName,
    number: row.number,
  };
}

function matches(row: CodeProjectPullRequestRow, words: ReadonlyArray<string>): boolean {
  const text = `${row.title} #${String(row.number)} ${row.author} ${row.headBranch}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

/**
 * The pull requests this thread lists, with the ones a person links by hand.
 * The dialog says what a link is not: work on the pull request, which would
 * start a review or a follow-up. The search reads only what the host holds.
 */
export function LinkedPullRequestsDialog(props: LinkedPullRequestsDialogProps) {
  const { linking, listed } = props;
  const titleId = useId();
  const descriptionId = useId();
  const fieldId = useId();
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  // A pull request GitHub gave no answer about, which can be linked regardless.
  const [unread, setUnread] = useState<ThreadBoardPullRequestIdentity>();
  const [rows, setRows] = useState<ReadonlyArray<CodeProjectPullRequestRow>>([]);
  const [active, setActive] = useState(-1);

  const { client, projectId } = linking;
  useEffect(() => {
    let current = true;
    client
      .queryProjectPullRequests({ version: 1 })
      .then((view) => {
        if (!current) return;
        setRows(
          view.rows.filter(
            (row) => String(row.projectId) === String(projectId) && row.forge === undefined,
          ),
        );
      })
      // Without the list, a number and an address still link.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [client, projectId]);

  const typed = text.trim();
  const reference = useMemo((): ThreadBoardPullRequestIdentity | undefined => {
    const parsed = parseLinkedPullRequestReference(typed, {
      ...(linking.repository === undefined ? {} : { repository: linking.repository }),
      ...(linking.host === undefined ? {} : { host: linking.host }),
    });
    return parsed === undefined
      ? undefined
      : {
          projectId,
          repositoryOwner: parsed.owner,
          repositoryName: parsed.repository,
          number: parsed.number,
        };
  }, [linking.host, linking.repository, projectId, typed]);
  const listedKeys = useMemo(
    () => new Set(listed.map((summary) => keyOf(summary.identity))),
    [listed],
  );
  const found = useMemo(() => {
    const free = rows.filter((row) => !listedKeys.has(keyOf(identityOf(row))));
    if (reference !== undefined) {
      return free.filter((row) => keyOf(identityOf(row)) === keyOf(reference));
    }
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    return free.filter((row) => matches(row, words));
  }, [listedKeys, reference, rows, typed]);
  const offered = found.slice(0, MOST_OFFERED);

  async function run(change: () => Promise<string | undefined>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    setUnread(undefined);
    try {
      const refusal = await change();
      setMessage(refusal);
      if (refusal === undefined) {
        setText("");
        setActive(-1);
      }
    } catch {
      setMessage("Octant could not change this thread's pull requests.");
    } finally {
      setBusy(false);
      // The pressed row or option may be gone; the field is where the next one starts.
      field.current?.focus();
    }
  }

  /** Links it, after the one read that gives a pull request the list lacks its title and state. */
  async function link(identity: ThreadBoardPullRequestIdentity): Promise<string | undefined> {
    if (listedKeys.has(keyOf(identity))) {
      return `This thread already lists #${String(identity.number)}.`;
    }
    if (!rows.some((row) => keyOf(identityOf(row)) === keyOf(identity))) {
      const read = await client
        .refreshProjectPullRequestDetail(identity)
        .then((view) =>
          view.detail.state !== "unavailable"
            ? "answered"
            : view.freshness.staleReason === "disconnected" ||
                view.freshness.staleReason === "github-signed-out"
              ? "signed-out"
              : "unread",
        )
        .catch(() => "unread");
      // A repository the Project does not read is answered as empty, and the link's own refusal names it.
      if (read !== "answered") {
        setUnread(identity);
        return read === "signed-out"
          ? `Octant is not signed in to GitHub, so it cannot read pull request #${String(identity.number)} or list it until it is.`
          : `Octant could not read pull request #${String(identity.number)}. It may not exist, or GitHub cannot be reached right now.`;
      }
    }
    return linking.onLink(identity);
  }

  function submit(): void {
    const chosen = offered[active];
    const target = chosen === undefined ? reference : identityOf(chosen);
    if (target !== undefined) {
      void run(() => link(target));
      return;
    }
    if (typed === "") return;
    setUnread(undefined);
    setMessage(
      "That names no pull request here. Choose one from the list, paste its address, or write owner/repo#12 or #12.",
    );
  }

  const listbox = useOctantListbox({
    count: offered.length,
    activeIndex: active,
    onActiveIndexChange: setActive,
    allowHomeEnd: false,
  });
  const optionId = (index: number) => `${listId}-${String(index)}`;

  return (
    <OctantDialog
      className="project-dialog linked-prs"
      describedBy={descriptionId}
      initialFocus={field}
      label="Linked pull requests"
      labelledBy={titleId}
      onClose={() => {
        if (!busy) props.onClose();
      }}
      open
      popupId="linked-pull-requests-dialog"
    >
      <OctantDialogHeader title="Linked pull requests" titleId={titleId} />
      <p id={descriptionId}>
        A pull request linked here is listed with this thread. Linking one starts no review and no
        follow-up; that waits until the thread itself changes the pull request.
      </p>
      {listed.length === 0 ? (
        <p>No pull request is linked to this thread.</p>
      ) : (
        <ul className="linked-issues__list linked-prs__list">
          {listed.map((summary) => {
            const { identity } = summary;
            const mark = pullRequestStateMark(summary.state);
            return (
              <li className="linked-issues__row" key={keyOf(identity)}>
                <PullRequestWords
                  mark={mark}
                  meta={`#${String(identity.number)}`}
                  title={summary.title}
                />
                <OctantButton
                  aria-label={`Unlink #${String(identity.number)}, ${summary.title}`}
                  disabled={busy}
                  onClick={() => void run(() => linking.onUnlink(identity))}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Unlink
                </OctantButton>
              </li>
            );
          })}
        </ul>
      )}
      <div className="project-dialog__field linked-prs__field">
        <label htmlFor={fieldId}>Link a pull request</label>
        <OctantListboxInput
          {...(listbox.activeIndex < 0
            ? {}
            : { activeDescendantId: optionId(listbox.activeIndex) })}
          autoComplete="off"
          controlsId={offered.length === 0 ? undefined : listId}
          expanded={offered.length > 0}
          id={fieldId}
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            setMessage(undefined);
            setUnread(undefined);
            // The first match is the one Enter links, but only once something is typed.
            setActive(next.trim() === "" ? -1 : 0);
          }}
          onKeyDown={(event) => {
            if (listbox.handleKeyDown(event)) return;
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
          placeholder="Search, #12, owner/repo#12 or an address"
          readOnly={busy}
          ref={field}
          type="text"
          value={text}
        />
      </div>
      {offered.length === 0 ? null : (
        <OctantListbox
          aria-label="Pull requests in this Project"
          className="linked-prs__found"
          id={listId}
        >
          {offered.map((row, index) => (
            <OctantListboxOption
              active={index === listbox.activeIndex}
              className="linked-prs__option"
              disabled={busy}
              id={optionId(index)}
              key={keyOf(identityOf(row))}
              onClick={() => void run(() => link(identityOf(row)))}
              selected={index === listbox.activeIndex}
            >
              <PullRequestWords
                mark={pullRequestRowStateMark(row)}
                meta={`#${String(row.number)} \u00b7 ${row.author}`}
                title={row.title}
              />
            </OctantListboxOption>
          ))}
        </OctantListbox>
      )}
      {found.length > offered.length ? (
        <p className="linked-issues__meta">
          {`${String(found.length - offered.length)} more. Type to narrow the list.`}
        </p>
      ) : null}
      {message === undefined ? null : (
        <OctantAlert tone="danger">
          {message}
          {unread === undefined ? null : " You can still link it by its number."}
        </OctantAlert>
      )}
      <OctantDialogFooter>
        <OctantButton disabled={busy} onClick={props.onClose} type="button" variant="secondary">
          Close
        </OctantButton>
        {unread === undefined ? (
          <OctantButton
            disabled={busy || (typed === "" && active < 0)}
            onClick={submit}
            type="button"
            variant="solid"
          >
            Link
          </OctantButton>
        ) : (
          <OctantButton
            disabled={busy}
            onClick={() => void run(() => linking.onLink(unread))}
            type="button"
            variant="solid"
          >
            {`Link #${String(unread.number)} anyway`}
          </OctantButton>
        )}
      </OctantDialogFooter>
    </OctantDialog>
  );
}

function PullRequestWords(props: {
  readonly mark: ReturnType<typeof pullRequestStateMark>;
  readonly title: string;
  readonly meta: string;
}) {
  const { Icon, label, tone } = props.mark;
  return (
    <>
      <span className="linked-prs__state" data-pr-state={tone}>
        <Icon aria-hidden="true" size={16} />
        <span className="sr-only">{label}</span>
      </span>
      <span className="linked-issues__text">
        <span>{props.title}</span>
        <span className="linked-issues__meta">{props.meta}</span>
      </span>
    </>
  );
}
