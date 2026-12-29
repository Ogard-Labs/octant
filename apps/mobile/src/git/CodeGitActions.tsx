import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import {
  loadMobileCodeBoardCard,
  loadMobileCommitChanges,
  pushMobileCodeBranch,
  type MobileCommitChanges,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { CodeOperationCommand, ThreadWithCheckout } from "@octant/contracts";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { useTheme } from "../../design-system";
import { CreatePullRequestSheet } from "../pulls/CreatePullRequestSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { CodeCommitSheet } from "./CodeCommitSheet";
import { CODE_GIT_COPY as COPY } from "./codeGitCopy";
import { announceGitOutcome, type GitNotice } from "./GitSheetParts";
import { SwitchBranchSheet } from "./SwitchBranchSheet";
import { confirmGit, pushTarget } from "./gitTarget";

/** What this device may ask of a checkout thread's checkout; the host decides each step again. */
export interface CodeGitStanding {
  readonly watchingOnly: boolean;
  readonly actsAsHostPerson: boolean;
  readonly onServer: boolean;
  readonly confirmOperation?:
    | ((command: CodeOperationCommand) => Promise<string | undefined>)
    | undefined;
}

export function codeGitOffers(
  thread: Pick<ThreadWithCheckout, "executionPolicy">,
  standing: CodeGitStanding,
): { readonly commits: boolean; readonly movesBranch: boolean; readonly suggests: boolean } {
  const commits =
    !standing.watchingOnly &&
    thread.executionPolicy !== "plan" &&
    (!decidesCodeEffectsByApproval(thread.executionPolicy) ||
      standing.confirmOperation !== undefined);
  return {
    commits,
    // Which branch a checkout is on is its person's to say, and a server's
    // checkout keeps the branch the thread was made with.
    movesBranch: commits && standing.actsAsHostPerson && !standing.onServer,
    suggests: commits && !standing.onServer,
  };
}

/**
 * Commit, push and switch branch for a checkout thread, where its branch and its
 * changes are shown. `Environment` has all three rows; `Review` only Commit,
 * over the list it commits from.
 */
export function CodeGitActions(props: {
  readonly place: "environment" | "review";
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  readonly standing: CodeGitStanding;
  /** Commits the remote does not have, where the host counted them. */
  readonly commitsAhead?: number | undefined;
  /** The checkout has moved: the place reads itself again and shows what was done. */
  readonly onDone: (outcome?: string) => void;
}) {
  const { colors } = useTheme();
  const { onDone, standing, thread, transport } = props;
  const [changes, setChanges] = useState<MobileCommitChanges | undefined>();
  const [justPushed, setJustPushed] = useState<MobileCommitChanges["push"]>();
  const [revision, setRevision] = useState(0);
  const [sheet, setSheet] = useState<"commit" | "switch" | "pull-request" | undefined>();
  const [pushing, setPushing] = useState(false);
  const [notice, setNotice] = useState<GitNotice | undefined>();
  // The place is read again once the sheet is out of the way: reading it takes
  // these rows, and the sheet over them, off the screen.
  const moved = useRef(false);
  const offers = codeGitOffers(thread, standing);

  useEffect(() => {
    setChanges(undefined);
    if (!offers.commits) return;
    let current = true;
    void loadMobileCommitChanges(transport, thread).then((read) => {
      if (current) setChanges(read.status === "ready" ? read.value : undefined);
    });
    return () => {
      current = false;
    };
  }, [offers.commits, thread.checkoutId, thread.id, transport, revision]);

  if (!offers.commits) return null;
  const confirm =
    standing.confirmOperation === undefined ? {} : { confirmOperation: standing.confirmOperation };
  const close = () => {
    setSheet(undefined);
    if (!moved.current) return;
    moved.current = false;
    onDone();
  };
  const target = props.commitsAhead === 0 ? undefined : changes?.push;

  const push = async () => {
    if (pushing || target === undefined) return;
    setPushing(true);
    setNotice(undefined);
    const outcome = await pushMobileCodeBranch({
      transport,
      thread,
      shownTarget: target,
      ...confirmGit(standing.confirmOperation, pushTarget(thread, target)),
    });
    setPushing(false);
    const next: GitNotice =
      outcome.status === "pushed"
        ? { tone: "done", text: COPY.pushed(outcome.branch, outcome.remote) }
        : {
            tone: outcome.reason === "cancelled" ? "quiet" : "failed",
            text: COPY.pushRefusal(outcome),
          };
    announceGitOutcome(next);
    if (outcome.status === "pushed") onDone(next.text);
    else {
      setNotice(next);
      if (outcome.reason === "branch-moved" || outcome.reason === "changed")
        setRevision((value) => value + 1);
    }
  };

  const environment = props.place === "environment";
  const nothing = changes?.files.length === 0;
  return (
    <View testID="mobile-code-git">
      <ListSection title={environment ? COPY.section : undefined}>
        <ListRow
          accessory={nothing ? "none" : "chevron"}
          icon="checkmark-circle-outline"
          label={COPY.commitRow}
          last={!environment}
          onPress={() => setSheet("commit")}
          testID="mobile-code-git-commit"
          value={changes === undefined ? undefined : COPY.commitCount(changes.files.length)}
        />
        {environment && target !== undefined ? (
          <ListRow
            accessory="none"
            detail={pushTarget(thread, target)}
            icon="arrow-up"
            label={pushing ? COPY.pushing : COPY.push(target.remote)}
            last={!offers.movesBranch && notice === undefined}
            onPress={pushing ? undefined : () => void push()}
            testID="mobile-code-git-push"
            value={props.commitsAhead === undefined ? undefined : COPY.ahead(props.commitsAhead)}
          />
        ) : null}
        {notice === undefined ? null : (
          <ListNote
            last={!offers.movesBranch}
            testID="mobile-code-git-notice"
            text={notice.text}
            tone={notice.tone === "failed" ? colors.danger : colors.textSecondary}
          />
        )}
        {environment && offers.movesBranch ? (
          <ListRow
            accessory="chevron"
            icon="git-branch-outline"
            label={COPY.switchRow}
            last
            onPress={() => setSheet("switch")}
            testID="mobile-code-git-switch"
          />
        ) : null}
      </ListSection>
      <CodeCommitSheet
        {...confirm}
        canMakeBranch={offers.movesBranch}
        canSuggest={offers.suggests}
        offersPullRequest={async (branch) => {
          const card = await loadMobileCodeBoardCard(transport, String(thread.id));
          if (card.status !== "ready") return false;
          const linked = card.value?.linkedPullRequest;
          // A new branch has no pull request, whatever the thread's first one has.
          return linked?.kind === "none" || (linked !== undefined && linked.headBranch !== branch);
        }}
        onChanged={() => {
          moved.current = true;
        }}
        onClose={close}
        onCreatePullRequest={(target) => {
          setJustPushed(target);
          setSheet("pull-request");
        }}
        thread={thread}
        transport={transport}
        visible={sheet === "commit"}
      />
      {offers.movesBranch ? (
        <SwitchBranchSheet
          {...confirm}
          onClose={close}
          onCommitFirst={() => setSheet("commit")}
          onSwitched={(branch) => {
            setSheet(undefined);
            onDone(COPY.switched(branch));
          }}
          thread={thread}
          transport={transport}
          visible={sheet === "switch"}
        />
      ) : null}
      <CreatePullRequestSheet
        {...confirm}
        justPushed={justPushed}
        onClose={close}
        onCreated={() => {
          moved.current = true;
        }}
        thread={thread}
        transport={transport}
        visible={sheet === "pull-request"}
      />
    </View>
  );
}
