import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import type { MobileRemoteTransport, RemoteSessionStanding } from "@octant/client-runtime";
import {
  createMobileThreadMoveRequestClient,
  createMoveScratchFolder,
} from "@octant/client-runtime/thread-move-request-client";
import {
  movedMessageFits,
  movedThreadRoute,
  MOVE_CONTINUATION,
  moveCanContinue,
  moveMessageKey,
} from "@octant/domain/thread-move-prompt";
import type { MovedThreadReference } from "@octant/contracts";
import type { MoveProjectChoice, PersonalMoveResult } from "@octant/contracts/thread-move-requests";
import { radii, space, typography, useTheme } from "../../design-system";
import { IncomingMoveCards } from "../surfaces/ThreadMoveRequestCards";
import { BottomSheet } from "../ui/BottomSheet";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SwitchRow } from "../ui/SwitchRow";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { MOVE_COPY } from "./moveCopy";
import { moveReview, type MoveReviewEntry } from "./moveReview";
import type { MovePreview } from "./moveState";
import type { MoveAction, ThreadMove } from "./useThreadMove";
import { tShared } from "../language/translate";

/** This phone's own pairing with the computer a thread moves to, where it has one. */
export interface MoveDestination {
  readonly transport: MobileRemoteTransport | undefined;
  readonly standing: RemoteSessionStanding & { readonly checking?: boolean };
}

export interface MoveThreadSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly move: ThreadMove;
  readonly thread: MovedThreadReference;
  /** The thread's own computer, which runs the move. */
  readonly host: string;
  readonly transport: MobileRemoteTransport;
  readonly destination: MoveDestination;
  /** Opens the moved thread; absent while the phone is not connected to its new computer. */
  readonly onOpenThere?: (() => void) | undefined;
}

/** A full pairing its own person made, which may send there and make a folder there. */
const actsThere = ({ transport, standing }: MoveDestination): boolean =>
  transport !== undefined &&
  standing.checking !== true &&
  standing.actsAsHostPerson &&
  (standing.accessLevel === undefined || standing.accessLevel === "full");

/**
 * Moving a thread to another of the person's computers: choose one, see what
 * moves and what stays, then confirm. The thread's own computer runs every
 * step, so the sheet can close at any point and open again where the move
 * stands (hub-and-spokes.md, Moving a personal conversation).
 */
export function MoveThreadSheet(props: MoveThreadSheetProps) {
  const { move, visible } = props;
  const { status } = move.state.result ?? {};
  const said = useRef<string | undefined>(undefined);
  // An outcome is felt and spoken once, when a command brings it.
  useEffect(() => {
    const outcome = move.state.uncertain ? "uncertain" : status;
    const before = said.current;
    said.current = outcome;
    if (!visible || before === undefined || before === outcome || outcome === undefined) return;
    const words = spokenOutcome(move.state.uncertain, move.state.result, props.host);
    if (words !== undefined) AccessibilityInfo.announceForAccessibility(tShared(words));
    if (outcome === "complete") hapticSuccess();
    else if (outcome === "refused" || outcome === "uncertain") hapticFailure();
  }, [move.state, props.host, status, visible]);
  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID="mobile-move-thread"
      title={MOVE_COPY.title}
      visible={visible}
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <MoveStep {...props} />
      </ScrollView>
    </BottomSheet>
  );
}

function spokenOutcome(
  uncertain: boolean,
  result: PersonalMoveResult | undefined,
  host: string,
): string | undefined {
  if (uncertain) return MOVE_COPY.uncertain(host);
  switch (result?.status) {
    case "refused":
      return result.message;
    case "preview":
      return MOVE_COPY.question(result.name);
    case "pending":
      return MOVE_COPY.waiting(result.name, host);
    case "complete":
      return `${MOVE_COPY.moved(result.name)}. ${MOVE_COPY.readOnly}`;
    default:
      return undefined;
  }
}

function MoveStep(props: MoveThreadSheetProps) {
  const { move, host, destination } = props;
  const { state, pending, run } = move;
  const { result, failure } = state;
  const busy = pending !== undefined;
  const again = (kind: "inspect" | "retry" | "cancel") => () => void run({ kind });

  if (pending === "prompt") return <Waiting text={MOVE_COPY.reviewing} />;
  if (state.uncertain)
    return (
      <Step text={MOVE_COPY.uncertain(host)} testID="mobile-move-uncertain">
        <ToolButton
          busy={busy}
          label={MOVE_COPY.check}
          onPress={again("inspect")}
          primary
          testID="mobile-move-check"
        />
      </Step>
    );
  if (failure === "update-host" || failure === "not-allowed")
    return <CannotMove {...props} failure={failure} />;
  if (result === undefined)
    return failure === undefined ? (
      <Waiting text={MOVE_COPY.checking} />
    ) : (
      <Step text={MOVE_COPY.unreachable(host)} testID="mobile-move-unreachable">
        <ToolButton
          busy={busy}
          label={MOVE_COPY.tryAgain}
          onPress={again("inspect")}
          testID="mobile-move-try-again"
        />
      </Step>
    );
  const back = (
    <ToolButton
      disabled={busy}
      label={MOVE_COPY.back}
      onPress={again("inspect")}
      testID="mobile-move-back"
    />
  );
  const lost =
    failure === undefined ? null : (
      <ListSection testID="mobile-move-unreachable">
        <ListNote last text={MOVE_COPY.unreachable(host)} />
      </ListSection>
    );
  switch (result.status) {
    case "available":
      return (
        <>
          {lost}
          {result.alsoContinuesOn === undefined ? null : (
            <ListSection>
              <ListNote last text={MOVE_COPY.alsoContinues(result.alsoContinuesOn)} />
            </ListSection>
          )}
          {pending === "preview" ? (
            <Waiting text={MOVE_COPY.reviewing} />
          ) : result.computers.length === 0 ? (
            <ListSection testID="mobile-move-no-computers">
              <ListNote last text={MOVE_COPY.noComputers(host)} />
            </ListSection>
          ) : (
            <ListSection footer={MOVE_COPY.chooseFooter} title={MOVE_COPY.choose}>
              {result.computers.map((computer, index) => (
                <ListRow
                  accessory="chevron"
                  detail={
                    result.previousComputer === computer.memberId ? MOVE_COPY.moveBack : undefined
                  }
                  disabled={busy}
                  icon="desktop-outline"
                  key={computer.memberId}
                  label={computer.name}
                  last={index === result.computers.length - 1}
                  onPress={() => void run({ kind: "preview", destination: computer.memberId })}
                  testID={`mobile-move-to-${computer.memberId}`}
                />
              ))}
            </ListSection>
          )}
        </>
      );
    case "projects":
    case "scratch":
      return (
        <>
          {lost}
          <ChooseProject
            busy={busy}
            destination={destination}
            key={result.destination}
            onChoose={(projectChoice) =>
              void run({ kind: "preview", destination: result.destination, projectChoice })
            }
            result={result}
          />
          <Actions>{back}</Actions>
        </>
      );
    case "preview":
      return (
        <>
          {lost}
          <Review {...props} back={back} key={moveMessageKey(result)} preview={result} />
        </>
      );
    case "pending": {
      const changed = result.projectTerminalChanged
        ? MOVE_COPY.terminalChanged
        : result.schedulesChanged
          ? MOVE_COPY.schedulesChanged
          : undefined;
      return (
        <Step
          text={changed ?? MOVE_COPY.waiting(result.name, host)}
          testID="mobile-move-pending"
          working={changed === undefined}
        >
          {result.canCancel ? (
            <ToolButton
              disabled={busy}
              label={MOVE_COPY.cancelMove}
              onPress={again("cancel")}
              testID="mobile-move-cancel"
            />
          ) : null}
          <ToolButton
            disabled={busy || changed !== undefined}
            label={MOVE_COPY.retry}
            onPress={again("retry")}
            primary
            testID="mobile-move-retry"
          />
        </Step>
      );
    }
    case "complete": {
      const where = result.continuedOn ?? result.name;
      return (
        <Step
          text={[
            `${result.continuedOn === undefined ? MOVE_COPY.moved(where) : MOVE_COPY.continuedOn(where)}. ${MOVE_COPY.readOnly}`,
            ...(state.continuation === "accepted" ? [MOVE_COPY.accepted(result.name)] : []),
            ...(state.continuation === "unconfirmed" ? [MOVE_COPY.unconfirmed(result.name)] : []),
            ...(props.onOpenThere === undefined ? [MOVE_COPY.notConnected(result.name)] : []),
          ].join("\n\n")}
          testID="mobile-move-complete"
        >
          {props.onOpenThere === undefined ? null : (
            <ToolButton
              label={MOVE_COPY.openThere}
              onPress={props.onOpenThere}
              primary
              testID="mobile-move-open-there"
            />
          )}
        </Step>
      );
    }
    case "refused":
      return (
        <Step
          text={[
            tShared(result.message),
            ...(result.setup === undefined ? [] : [MOVE_COPY.setupProject(result.setup.name)]),
          ].join("\n\n")}
          testID="mobile-move-refused"
        >
          {back}
        </Step>
      );
    default:
      // The other replies answer commands this sheet never sends.
      return <Step text={MOVE_COPY.unreachable(host)}>{back}</Step>;
  }
}

/** The host takes no move from this phone; the older suggestion still reaches its window. */
function CannotMove(
  props: MoveThreadSheetProps & { readonly failure: "update-host" | "not-allowed" },
) {
  const { host, thread, transport } = props;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const request = async () => {
    setBusy(true);
    setNotice(undefined);
    const answer = await createMobileThreadMoveRequestClient(transport).answer({
      kind: "request-move",
      thread,
    });
    const requested = answer !== "unavailable" && answer.status === "answered";
    const words = requested ? MOVE_COPY.requested(host) : MOVE_COPY.requestFailed;
    if (requested) hapticSuccess();
    else hapticFailure();
    AccessibilityInfo.announceForAccessibility(tShared(words));
    setNotice(words);
    setBusy(false);
  };
  return (
    <Step
      text={
        tShared(notice) ??
        `${props.failure === "update-host" ? MOVE_COPY.updateHost(host) : MOVE_COPY.notAllowed(host)}\n\n${MOVE_COPY.requestInstead(host)}`
      }
      testID={`mobile-move-${props.failure}`}
    >
      <ToolButton
        busy={busy}
        label={MOVE_COPY.request}
        onPress={() => void request()}
        testID="mobile-move-request"
      />
    </Step>
  );
}

function ChooseProject(props: {
  readonly result: Extract<PersonalMoveResult, { status: "projects" | "scratch" }>;
  readonly destination: MoveDestination;
  readonly busy: boolean;
  readonly onChoose: (choice: MoveProjectChoice) => void;
}) {
  const { result, destination, busy } = props;
  const [folder, setFolder] = useState<"creating" | "failed">();
  if (result.status === "projects")
    return (
      <ListSection title={MOVE_COPY.chooseProject(result.name)}>
        {result.projects.map((project, index) => (
          <ListRow
            accessory="chevron"
            detail={project.projectId.slice(0, 8)}
            disabled={busy}
            icon="folder-outline"
            key={project.projectId}
            label={project.name}
            last={index === result.projects.length - 1}
            onPress={() =>
              props.onChoose({
                projectId: project.projectId,
                bindingRevisionId: project.bindingRevisionId,
              })
            }
            testID={`mobile-move-project-${project.projectId}`}
          />
        ))}
      </ListSection>
    );
  const { transport } = destination;
  if (folder === "failed")
    return (
      <ListSection testID="mobile-move-scratch-failed">
        <ListNote last text={MOVE_COPY.scratchFailed(result.name)} />
      </ListSection>
    );
  if (transport === undefined || !actsThere(destination))
    return (
      <ListSection testID="mobile-move-scratch-unpaired">
        <ListNote last text={MOVE_COPY.scratchNeedsPairing(result.name)} />
      </ListSection>
    );
  const create = async () => {
    setFolder("creating");
    // The folder may exist after a lost reply, so nothing repeats the request.
    const created = await createMoveScratchFolder(transport).catch(() => undefined);
    setFolder(created === undefined ? "failed" : undefined);
    if (created !== undefined) props.onChoose(created);
  };
  return (
    <Step text={MOVE_COPY.scratch(result.name)} testID="mobile-move-scratch">
      <ToolButton
        busy={busy || folder === "creating"}
        label={
          folder === "creating" ? MOVE_COPY.scratchCreating : MOVE_COPY.scratchCreate(result.name)
        }
        onPress={() => void create()}
        primary
        testID="mobile-move-scratch-create"
      />
    </Step>
  );
}

function Review(
  props: MoveThreadSheetProps & { readonly preview: MovePreview; readonly back: ReactNode },
) {
  const { colors } = useTheme();
  const { preview, host, move, destination } = props;
  const { name } = preview;
  const [summaryOf, setSummaryOf] = useState<string>();
  const requested = move.state.continueAt === preview.destination;
  const mayContinue = movedThreadRoute(preview) === props.thread.mode && moveCanContinue(preview);
  const [continuing, setContinuing] = useState(requested && mayContinue);
  const [prompt, setPrompt] = useState(requested ? tShared(MOVE_CONTINUATION) : "");
  const busy = move.pending !== undefined;
  const review = moveReview(preview, host);
  const canSummarize =
    preview.canSummarize === true &&
    preview.summaryProvider !== undefined &&
    preview.summaryModel !== undefined &&
    (preview[THREAD_ROUTE.folder] !== undefined || preview[THREAD_ROUTE.checkout] !== undefined);
  // The offer holds for the review it was made with; a changed review asks again.
  const summarize = canSummarize && summaryOf === preview.review;
  const ready = mayContinue && actsThere(destination);
  const instruction = prompt.trim();
  const fits = movedMessageFits(preview, instruction);
  const ask = preview.phoneRequired === true && preview.phoneRequestId === undefined;
  const selection = {
    destination: preview.destination,
    ...(preview.projectChoice === undefined ? {} : { projectChoice: preview.projectChoice }),
    ...(preview.selectedUntracked === undefined
      ? {}
      : { selectedUntracked: preview.selectedUntracked }),
  };
  const confirm = () => {
    if (busy) return;
    if (ask) {
      void move.run({ kind: "preview", ...selection, askPhone: preview.review });
      return;
    }
    if (continuing && (!ready || !instruction || !fits)) return;
    const action: MoveAction = {
      kind: "confirm",
      ...selection,
      review: preview.review,
      ...(preview.phoneRequestId === undefined ? {} : { phoneRequestId: preview.phoneRequestId }),
      ...(summarize ? { summarize: true as const } : {}),
    };
    void move.run(
      action,
      continuing ? { preview, instruction, transport: () => destination.transport } : undefined,
    );
  };
  const selectFile = (path: string) => {
    const { [THREAD_ROUTE.checkout]: checkout, untracked } = preview;
    if (checkout === undefined || untracked === undefined) return;
    const chosen = new Set(preview.selectedUntracked);
    if (!chosen.delete(path)) chosen.add(path);
    void move.run({
      kind: "preview",
      destination: preview.destination,
      projectChoice: {
        projectId: checkout.project.projectId,
        bindingRevisionId: checkout.project.bindingRevisionId,
      },
      selectedUntracked: untracked.filter((file) => chosen.has(file)),
    });
  };
  const newFiles = preview[THREAD_ROUTE.checkout] === undefined ? [] : (preview.untracked ?? []);
  const model = `${preview.providerName} · ${preview.model}`;
  return (
    <>
      <Text accessibilityRole="header" style={[styles.question, { color: colors.textStrong }]}>
        {MOVE_COPY.question(name)}
      </Text>
      <Text style={[styles.model, { color: colors.textSecondary }]}>{model}</Text>
      <ListSection testID="mobile-move-moves" title={MOVE_COPY.moves}>
        <Entries entries={review.moves} />
      </ListSection>
      {newFiles.length === 0 ? null : (
        <ListSection footer={MOVE_COPY.newFilesFooter} title={MOVE_COPY.newFiles}>
          {newFiles.map((path, index) => (
            <FileChoice
              chosen={preview.selectedUntracked?.includes(path) === true}
              disabled={busy}
              key={path}
              last={index === newFiles.length - 1}
              onPress={() => selectFile(path)}
              path={path}
            />
          ))}
        </ListSection>
      )}
      <ListSection testID="mobile-move-stays" title={MOVE_COPY.stays(host)}>
        <Entries entries={review.stays} />
      </ListSection>
      {preview.phoneRequired === true ? (
        <ListSection testID="mobile-move-phone">
          <ListNote last text={ask ? MOVE_COPY.phoneAsk(name) : MOVE_COPY.phoneAnswer(name)} />
        </ListSection>
      ) : null}
      {!ask && preview.phoneRequired === true && destination.transport !== undefined ? (
        // Shown only where that computer chose this phone to answer.
        <View style={styles.approval}>
          <IncomingMoveCards transport={destination.transport} />
        </View>
      ) : null}
      {canSummarize ? (
        <ListSection
          footer={MOVE_COPY.summarizeCost(
            host,
            `${preview.summaryProvider} · ${preview.summaryModel}`,
          )}
        >
          <SwitchRow
            label={MOVE_COPY.summarize}
            onValueChange={(on) => setSummaryOf(on ? preview.review : undefined)}
            testID="mobile-move-summarize"
            value={summarize}
          />
        </ListSection>
      ) : null}
      {ready || continuing ? (
        <ListSection
          footer={
            !continuing
              ? MOVE_COPY.waits
              : !ready
                ? MOVE_COPY.continueLost(name)
                : !fits
                  ? preview[THREAD_ROUTE.checkout] === undefined
                    ? MOVE_COPY.tooLong
                    : MOVE_COPY.tooLongCheckout
                  : MOVE_COPY.continueCost(name, model)
          }
        >
          <SwitchRow
            label={MOVE_COPY.continueSwitch}
            onValueChange={setContinuing}
            testID="mobile-move-continue-switch"
            value={continuing}
          />
          {continuing ? (
            <TextInput
              accessibilityLabel={MOVE_COPY.message}
              editable={!busy}
              multiline
              onChangeText={setPrompt}
              placeholder={MOVE_COPY.message}
              placeholderTextColor={colors.textTertiary}
              style={[
                styles.message,
                { color: colors.textPrimary, borderTopColor: colors.hairline },
              ]}
              testID="mobile-move-message"
              value={prompt}
            />
          ) : null}
        </ListSection>
      ) : (
        <Text style={[styles.waits, { color: colors.textSecondary }]}>
          {mayContinue
            ? MOVE_COPY.continueNeedsPairing(name)
            : requested && preview.attachmentReview?.length
              ? MOVE_COPY.attachmentsPause(name)
              : MOVE_COPY.waits}
        </Text>
      )}
      <Actions>
        {props.back}
        <ToolButton
          busy={busy}
          disabled={!ask && continuing && (!ready || instruction === "" || !fits)}
          label={
            move.pending === "confirm"
              ? MOVE_COPY.moving
              : ask
                ? MOVE_COPY.askPhone
                : continuing
                  ? MOVE_COPY.moveContinue
                  : MOVE_COPY.movePause
          }
          onPress={confirm}
          primary
          testID="mobile-move-confirm"
        />
      </Actions>
    </>
  );
}

function Entries(props: { readonly entries: ReadonlyArray<MoveReviewEntry> }) {
  return props.entries.map((entry, index) => (
    <Entry entry={entry} key={entry.id} last={index === props.entries.length - 1} />
  ));
}

function Entry(props: { readonly entry: MoveReviewEntry; readonly last: boolean }) {
  const { colors } = useTheme();
  const { entry, last } = props;
  const [open, setOpen] = useState(entry.folded !== true);
  const divider = last
    ? null
    : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline };
  const items = open ? (entry.items ?? []) : [];
  const text = <Text style={[styles.entryText, { color: colors.textPrimary }]}>{entry.text}</Text>;
  return (
    <View style={[styles.entry, divider]}>
      {entry.folded === true ? (
        <Pressable
          accessibilityLabel={entry.text}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={styles.fold}
          testID={`mobile-move-${entry.id}`}
        >
          {text}
          <Icon color={colors.textTertiary} name={open ? "chevron-up" : "chevron-down"} size={16} />
        </Pressable>
      ) : (
        text
      )}
      {entry.note === undefined ? null : (
        <Text style={[styles.itemLabel, { color: colors.textSecondary }]}>
          {tShared(entry.note)}
        </Text>
      )}
      {items.map((item, index) => (
        <View key={index} style={styles.item}>
          <Text style={[styles.itemLabel, { color: colors.textSecondary }]}>{item.label}</Text>
          {item.detail === undefined || item.detail === "" ? null : (
            <Text style={[styles.itemDetail, { color: colors.textTertiary }]}>
              {tShared(item.detail)}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

function FileChoice(props: {
  readonly path: string;
  readonly chosen: boolean;
  readonly disabled: boolean;
  readonly last: boolean;
  readonly onPress: () => void;
}) {
  const { colors } = useTheme();
  const { chosen, disabled } = props;
  return (
    <Pressable
      accessibilityLabel={props.path}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: chosen, disabled }}
      disabled={disabled}
      onPress={props.onPress}
      style={[
        styles.file,
        props.last
          ? null
          : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
      ]}
      testID={`mobile-move-file-${props.path}`}
    >
      <Icon
        color={chosen ? colors.accent : colors.textTertiary}
        name={chosen ? "checkmark-circle" : "ellipse-outline"}
        size={22}
      />
      <Text style={[styles.filePath, { color: colors.textPrimary }]}>{props.path}</Text>
    </Pressable>
  );
}

function Step(props: {
  readonly text: string;
  readonly testID?: string;
  readonly working?: boolean;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <>
      <ListSection>
        <View style={styles.step}>
          {props.working === true ? <ActivityIndicator color={colors.accent} /> : null}
          <Text
            style={[styles.stepText, { color: colors.textPrimary }]}
            {...(props.testID === undefined ? {} : { testID: props.testID })}
          >
            {props.text}
          </Text>
        </View>
      </ListSection>
      <Actions>{props.children}</Actions>
    </>
  );
}

function Waiting(props: { readonly text: string }) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={props.text} style={styles.waiting}>
      <ActivityIndicator color={colors.accent} />
      <Text style={[styles.entryText, { color: colors.textSecondary }]}>{props.text}</Text>
    </View>
  );
}

const Actions = (props: { readonly children: ReactNode }) => (
  <View style={styles.actions}>{props.children}</View>
);

const styles = StyleSheet.create({
  content: { paddingTop: space.sm, paddingBottom: space.xl },
  question: {
    ...typography.heading,
    fontWeight: "600",
    paddingHorizontal: space.md + space.md,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  model: {
    ...typography.detail,
    paddingHorizontal: space.md + space.md,
    marginTop: 2,
    marginBottom: space.md,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  entry: { marginLeft: space.md, paddingRight: space.md, paddingVertical: 10, gap: 6 },
  entryText: { ...typography.body, flexShrink: 1 },
  fold: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    minHeight: Platform.OS === "android" ? 48 : 44,
    marginVertical: -8,
  },
  item: { gap: 1 },
  itemLabel: { ...typography.detail },
  itemDetail: { ...typography.meta },
  file: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: Platform.OS === "android" ? 48 : 44,
    marginLeft: space.md,
    paddingRight: space.md,
    paddingVertical: 8,
  },
  filePath: { ...typography.body, flex: 1 },
  message: {
    ...typography.body,
    minHeight: 96,
    maxHeight: 220,
    padding: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    textAlignVertical: "top",
  },
  waits: {
    ...typography.detail,
    paddingHorizontal: space.md + space.md,
    marginBottom: space.lg,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  step: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md },
  stepText: { ...typography.body, flex: 1 },
  approval: { marginBottom: space.md, borderRadius: radii.md },
  waiting: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    padding: space.lg,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: space.sm,
    paddingHorizontal: space.md,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
});
