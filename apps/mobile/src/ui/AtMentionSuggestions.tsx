import type { MobileMentionFileScope, MobileRemoteTransport } from "@octant/client-runtime";
import type { AgentMentionCatalog } from "@octant/contracts/agent-mentions";
import {
  agentMentionChoices,
  agentMentionProjects,
  agentMentionFromChoice,
  formatAgentMention,
  formatAgentMentionAccountMeta,
  formatAgentMentionProviderRowMeta,
  insertAgentMention,
  insertAtMentionText,
  type AgentMention,
  type AgentMentionChoice,
} from "@octant/domain/agent-mentions";
import { threadMoveChoices, type MoveComputer } from "@octant/domain/thread-move-prompt";
import * as Clipboard from "expo-clipboard";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewInstance,
} from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { agentMentionLabel, agentMentionName as safe } from "./agentMentionDraft";
import { applyFileMention, type ActiveFileMention } from "./fileMentions";
import { fieldPaint } from "./fieldPaint";
import { hapticSelect } from "./haptics";
import { FileMark } from "./FileMark";
import { Icon } from "./Icon";
import type { MobileIconName } from "./IconButton";
import { hasProviderMark, ProviderMark } from "./ProviderMark";
import { Text, TextInput } from "./Text";
import { useAgentCatalog, useMentionFiles, type AgentMentionScope } from "./useAtMentionResults";
import { t, tShared } from "../language/translate";

type Computer = AgentMentionCatalog["computers"][number];
type Project = AgentMentionCatalog["projects"][number];
type Model = Extract<AgentMentionChoice, { kind: "model" }>;
type Account = Exclude<AgentMentionChoice, { kind: "computer" }>;

interface Step {
  readonly computer?: Computer;
  readonly project?: Project;
  readonly model?: Model;
  readonly hidden?: boolean;
}

interface Row {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly spoken: string;
  readonly icon: MobileIconName;
  /** The path of the file it names, whose type's mark stands for the icon. */
  readonly file?: string;
  readonly driver?: string;
  readonly more?: boolean;
  readonly choose: () => void;
}

export interface MentionKeyboard {
  readonly handleKey: (key: string) => boolean;
}

/** System Copy gets the visible label. This explicit action keeps the destination on paste. */
export function CopyAgentReference(props: { readonly text: string; readonly selection: boolean }) {
  const { colors } = useTheme();
  const [status, setStatus] = useState<string>();
  const title = props.selection ? t("Copy with references") : t("Copy reference");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={t("Keeps the exact provider or computer when pasted.")}
      testID="mobile-copy-agent-reference"
      style={styles.row}
      onPress={() => {
        void Clipboard.setStringAsync(props.text).then(
          (ok) => setStatus(ok ? t("Copied") : t("Couldn’t copy")),
          () => setStatus(t("Couldn’t copy")),
        );
      }}
    >
      <Icon name="copy-outline" size={16} color={colors.textSecondary} />
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.title, { color: colors.textSecondary }]}
      >
        {status ?? title}
      </Text>
    </Pressable>
  );
}

interface AtMentionSuggestionsProps {
  readonly ref: Ref<MentionKeyboard>;
  readonly draft: string;
  readonly active: ActiveFileMention;
  readonly maxHeight: number;
  readonly stackDetails: boolean;
  readonly agentScope: AgentMentionScope | undefined;
  readonly moveComputers?: ReadonlyArray<MoveComputer> | undefined;
  readonly agentTransport: MobileRemoteTransport | undefined;
  readonly fileScope: MobileMentionFileScope | undefined;
  readonly fileTransport: MobileRemoteTransport | undefined;
  readonly onChoose: (picked: {
    readonly draft: string;
    readonly caret: number;
    readonly path?: string;
    readonly label?: { readonly text: string; readonly shown: string };
  }) => void;
}

/** One list for the active @ token. Drill down without changing the draft until a final pick. */
export function AtMentionSuggestions(props: AtMentionSuggestionsProps) {
  const { colors } = useTheme();
  const { draft, active, agentTransport, agentScope } = props;
  const [saved, setSaved] = useState<{
    readonly step: Step;
    readonly transport: MobileRemoteTransport | undefined;
    readonly draft: string;
    readonly end: number;
  }>();
  const [filter, setFilter] = useState("");
  // A file search can finish after keyboard navigation has already started.
  // Keep the highlighted choice even when new results change its row number.
  const [highlight, setHighlight] = useState<string>();
  const list = useRef<ScrollViewInstance>(null);
  const positions = useRef(new Map<number, number>());
  const step: Step =
    saved && saved.transport === agentTransport && saved.draft === draft && saved.end === active.end
      ? saved.step
      : {};
  const { computer, project, model } = step;
  const root = !computer && !model;
  const moves =
    props.moveComputers && root ? threadMoveChoices(props.moveComputers, draft, active) : undefined;
  const answer = useAgentCatalog({
    transport: step.hidden || moves ? undefined : agentTransport,
    scope: agentScope,
    member: computer?.memberId,
    destinationProjectId: project?.projectId,
    query: root ? active.query : "",
  });
  const catalog = answer?.catalog;
  const files = useMentionFiles(
    root && !step.hidden && !moves ? props.fileTransport : undefined,
    props.fileScope,
    active.query,
  );
  const query = root ? active.query : filter;
  const agents = useMemo(
    () =>
      catalog && !model && (!computer || project)
        ? agentMentionChoices(
            project ? { ...catalog, computers: [] } : catalog,
            query,
            query.trim() === "" && !project ? 12 : 48,
          )
        : [],
    [catalog, model, computer, project, query],
  );
  useEffect(() => {
    setSaved(undefined);
    setFilter("");
  }, [draft, active.end, agentTransport]);
  useEffect(() => {
    setHighlight(undefined);
    list.current?.scrollTo({ y: 0, animated: false });
  }, [saved, query]);

  function open(next: Step) {
    setSaved({ step: next, transport: agentTransport, draft, end: active.end });
    setFilter("");
  }
  function back() {
    if (model) open(computer && project ? { computer, project } : {});
    else if (computer && project) open({ computer });
    else open(root ? { hidden: true } : {});
  }

  const destination =
    computer && project ? { member: computer.memberId, projectId: project.projectId } : undefined;
  function insert(tag: AgentMention, account?: Account) {
    const shown = agentMentionLabel(tag, {
      ...(account ? { provider: account.providerName } : {}),
      ...(account?.kind === "model" ? { model: account.modelName } : {}),
      ...(computer && project ? { computer: computer.name, project: project.name } : {}),
    });
    props.onChoose({
      ...insertAgentMention(draft, active, tag),
      label: { text: formatAgentMention(tag), shown },
    });
  }

  function pick(account: Account, reasoning?: string) {
    insert(agentMentionFromChoice(account, destination, reasoning), account);
  }

  function agentRow(choice: AgentMentionChoice): Row {
    if (choice.kind === "computer") {
      const title = safe(choice.name);
      return {
        id: "computer-" + choice.memberId,
        icon: "desktop-outline",
        title,
        detail: t("Computer"),
        spoken: t`Choose a Project on ${title}`,
        more: true,
        choose: () => open({ computer: choice }),
      };
    }
    const provider = safe(choice.providerName);
    const providerMeta = safe(formatAgentMentionAccountMeta(choice));
    if (choice.kind === "provider") {
      const detail = formatAgentMentionProviderRowMeta(choice);
      return {
        id: "provider-" + choice.providerInstanceId,
        icon: "server-outline",
        driver: choice.driverKind,
        title: provider,
        detail: detail === "Provider" ? t("Provider") : safe(detail),
        spoken: t`Mention provider ${providerMeta}`,
        choose: () => pick(choice),
      };
    }
    const title = safe(choice.modelName);
    const more = choice.reasoningValues.length > 0;
    return {
      id: "model-" + choice.providerInstanceId + "/" + choice.modelId,
      icon: "hardware-chip-outline",
      driver: choice.driverKind,
      title,
      detail: providerMeta,
      spoken: t`Mention model ${title} from ${providerMeta}`,
      more,
      choose: () => (more ? open({ ...step, model: choice }) : pick(choice)),
    };
  }

  const rows: Row[] = [];
  if (moves) {
    for (const item of moves) {
      const title = safe(item.label);
      rows.push({
        id: "move-" + item.memberId,
        icon: "desktop-outline",
        title,
        detail: t("Move thread"),
        spoken: t("Move to") + " " + title,
        choose: () => props.onChoose(insertAtMentionText(draft, active, item.reference)),
      });
    }
  } else if (model) {
    for (const reasoning of [undefined, ...model.reasoningValues]) {
      const title = reasoning ? safe(reasoning) : t("Provider default");
      rows.push({
        id: reasoning ? "reasoning-" + reasoning : "default",
        icon: "options-outline",
        title,
        spoken: t`Reasoning, ${title}`,
        choose: () => pick(model, reasoning),
      });
    }
  } else if (computer && !project) {
    for (const item of agentMentionProjects(catalog?.projects ?? [])) {
      const title = safe(item.name);
      if (!title.toLowerCase().includes(filter.toLowerCase())) continue;
      rows.push({
        id: "project-" + item.projectId,
        icon: "folder-outline",
        title,
        detail: t("Project"),
        spoken: t`Choose Project ${title}`,
        more: true,
        choose: () => open({ computer, project: item }),
      });
    }
  } else {
    if (destination && agents.length && !filter) {
      rows.push({
        id: "destination",
        icon: "desktop-outline",
        title: t("Use this computer"),
        spoken: t("Mention this computer and Project"),
        choose: () => insert({ kind: "computer", destination }),
      });
    }
    rows.push(...agents.map(agentRow));
    // Even a long model catalog leaves files near the top of the same list.
    const paths = (files ?? []).map<Row>(({ path, kind }) => {
      const label = formatScreenshotSafeLabel(path);
      const split = label.lastIndexOf("/");
      const folder = kind === "directory";
      return {
        id: "file-" + path,
        icon: folder ? "folder-outline" : "document-outline",
        ...(folder ? {} : { file: path }),
        title: label.slice(split + 1),
        ...(split > 0 ? { detail: label.slice(0, split) } : {}),
        spoken: folder ? t`Mention folder ${label}` : t`Mention file ${label}`,
        choose: () => props.onChoose({ ...applyFileMention(draft, active, path), path }),
      };
    });
    const needle = active.query.toLowerCase();
    const exact = paths.findIndex(
      (row) => row.title.toLowerCase() === needle || row.id.toLowerCase() === "file-" + needle,
    );
    if (exact >= 0) rows.unshift(...paths.splice(exact, 1));
    rows.push(...paths);
  }

  const selected = Math.max(
    0,
    rows.findIndex((row) => row.id === highlight),
  );
  const choose = (row: Row) => {
    hapticSelect();
    row.choose();
  };
  function handleKey(key: string) {
    if (step.hidden) return false;
    if (key === "Escape") {
      back();
      return true;
    }
    if (key === "Enter" || key === "Tab") {
      const row = rows[selected];
      if (row) choose(row);
      if (moves) return row !== undefined;
      return (
        row !== undefined ||
        !root ||
        files === undefined ||
        (!!agentTransport && (!answer || "pending" in answer))
      );
    }
    if (!rows.length || (key !== "ArrowDown" && key !== "ArrowUp")) return false;
    const next = (selected + (key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
    setHighlight(rows[next]?.id);
    list.current?.scrollTo({ y: positions.current.get(next) ?? 0, animated: false });
    return true;
  }
  useImperativeHandle(props.ref, () => ({ handleKey }));

  if (step.hidden || (root && !rows.length)) return null;
  const heading = model
    ? t`Reasoning · ${safe(model.modelName)}`
    : project && computer
      ? safe(computer.name) + " / " + safe(project.name)
      : computer
        ? t`Projects on ${safe(computer.name)}`
        : undefined;
  const searchable =
    !model &&
    computer &&
    catalog &&
    (project
      ? catalog.targets.reduce((count, item) => count + item.modelIds.length + 1, 0)
      : catalog.projects.length) > 6;
  return (
    <ScrollView
      ref={list}
      keyboardShouldPersistTaps="handled"
      style={[
        styles.list,
        {
          maxHeight: props.maxHeight,
          backgroundColor: colors.glassFillThin,
          borderColor: colors.glassStroke,
        },
      ]}
      testID="mobile-at-mention-suggestions"
    >
      {heading && (
        <Pressable
          accessibilityLabel={t`Back from ${heading}`}
          accessibilityRole="button"
          style={styles.row}
          onPress={back}
        >
          <Icon name="chevron-back" size={16} color={colors.textSecondary} />
          <Text style={[styles.title, { color: colors.textSecondary }]} numberOfLines={1}>
            {heading}
          </Text>
        </Pressable>
      )}
      {searchable && (
        <TextInput
          accessibilityLabel={project ? t("Find models and providers") : t("Find Projects")}
          placeholder={project ? t("Find models and providers") : t("Find Projects")}
          autoCorrect={false}
          autoCapitalize="none"
          value={filter}
          onChangeText={setFilter}
          style={[styles.search, fieldPaint(colors), { color: colors.textPrimary }]}
          placeholderTextColor={colors.textTertiary}
          onSubmitEditing={() => handleKey("Enter")}
        />
      )}
      {!rows.length && (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.status, { color: colors.textSecondary }]}
        >
          {!answer
            ? t("Loading…")
            : !catalog
              ? t("This computer is unavailable.")
              : filter
                ? t("No matches")
                : project
                  ? t("No models are available for this Project.")
                  : t("No available Projects")}
        </Text>
      )}
      {rows.map((row, index) => (
        <Pressable
          key={row.id}
          testID={
            row.id.startsWith("file-")
              ? "mobile-file-mention-" + row.id.slice(5)
              : "mobile-at-" + row.id
          }
          accessibilityRole="button"
          accessibilityLabel={row.spoken}
          accessibilityState={{ selected: index === selected }}
          onLayout={({ nativeEvent }) => positions.current.set(index, nativeEvent.layout.y)}
          onPress={() => choose(row)}
          style={({ pressed }) => [
            styles.row,
            (pressed || index === selected) && { backgroundColor: colors.controlHover },
          ]}
        >
          {row.driver && hasProviderMark(row.driver) ? (
            <ProviderMark driverKind={row.driver} size={17} />
          ) : row.file !== undefined ? (
            <FileMark path={row.file} size={17} />
          ) : (
            <Icon name={row.icon} size={17} color={colors.textSecondary} />
          )}
          <View style={props.stackDetails ? styles.stackedLabels : styles.labels}>
            <Text numberOfLines={1} style={[styles.title, { color: colors.textPrimary }]}>
              {row.title}
            </Text>
            {row.detail && (
              <Text
                numberOfLines={1}
                ellipsizeMode="head"
                style={[
                  styles.detail,
                  !props.stackDetails && styles.inlineDetail,
                  { color: colors.textSecondary },
                ]}
              >
                {tShared(row.detail)}
              </Text>
            )}
          </View>
          {row.more && <Icon name="chevron-forward" size={14} color={colors.textTertiary} />}
        </Pressable>
      ))}
      {project && !model && catalog?.targets.some((target) => target.omittedModels) && (
        <Text style={[styles.status, { color: colors.textSecondary }]}>
          {t("This computer shared a partial model list.")}
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: {
    marginBottom: space.xs,
    flexGrow: 0,
    borderRadius: radii.md,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: Platform.OS === "android" ? 48 : 44,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  labels: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { flexShrink: 1, fontWeight: "500", fontSize: typography.detail.fontSize },
  stackedLabels: { flex: 1, gap: 2 },
  detail: { fontSize: typography.caption.fontSize },
  inlineDetail: { maxWidth: "45%" },
  status: { padding: space.md, fontSize: typography.detail.fontSize },
  search: {
    padding: space.sm,
    marginHorizontal: space.md,
    fontSize: typography.detail.fontSize,
  },
});
