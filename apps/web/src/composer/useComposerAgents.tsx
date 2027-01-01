import type { PickerGroup } from "@octant/domain";
import {
  agentMentionChoices,
  agentMentionFromChoice,
  atMentionTail,
  formatAgentMention,
  formatAgentMentionAccountMeta,
  formatAgentMentionProviderRowMeta,
  insertAgentMention,
  type AgentMention,
  type AgentMentionMatch,
} from "@octant/domain/agent-mentions";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useAgentLabels } from "../providers/ThreadNativeSetupContext";
import type { PathMentionQuery } from "../checkout/pathMentions";
import {
  localAgentCatalog,
  useAgentCatalog,
  useAgentReader,
  useHostAgentSearch,
  type AgentPickerState,
  type ChosenDestination,
  type ComposerAgentScope,
  type ScopedAgentReader,
} from "./agentMenu";
import type { AtMenuRow } from "./useComposerAtMenu";

const loadAgentChip = () => import("./AgentMentionChip");
const AgentMentionChip = lazy(() =>
  loadAgentChip().then((module) => ({ default: module.AgentMentionChip })),
);

interface OpenPicker extends AgentPickerState {
  readonly source: ScopedAgentReader | undefined;
  readonly draft: string;
}

/** A choice edits only the active word. It never changes the lead model or computer. */
export function useComposerAgents(input: {
  readonly scope: ComposerAgentScope | undefined;
  readonly groups: ReadonlyArray<PickerGroup> | undefined;
  readonly draft: string;
  readonly token: PathMentionQuery | undefined;
  readonly closeMenu: () => void;
  readonly focus: (caret: number) => void;
  readonly onDraftChange: (draft: string, caret: number) => void;
}) {
  const { draft, groups, token } = input;
  const read = useAgentReader(input.scope);
  const [state, setState] = useState<OpenPicker>();
  const labels = useAgentLabels();
  const picker = state?.source === read && state?.draft === draft ? state : undefined;
  if (state !== undefined && picker === undefined) setState(undefined);
  const open = token !== undefined || picker !== undefined;
  useEffect(() => {
    if (open) void loadAgentChip().catch(() => undefined);
  }, [open]);
  const host = useAgentCatalog(read, { enabled: open });
  const [filter, setFilter] = useState("");
  const localFilter = picker && !picker.computer ? filter : "";
  const more = useHostAgentSearch(read, host.catalog, token?.query ?? localFilter);
  const scoped = input.scope !== undefined;
  const catalog = useMemo(() => {
    if (!open || (scoped && !more.catalog)) return undefined;
    return groups === undefined ? more.catalog : localAgentCatalog(groups, more.catalog);
  }, [open, groups, scoped, more.catalog]);

  const begin = (next: AgentPickerState) => {
    input.closeMenu();
    setFilter("");
    setState({ ...next, source: read, draft });
  };
  const close = (caret: number) => {
    setState(undefined);
    input.closeMenu();
    input.focus(caret);
  };
  const insert = (range: AgentPickerState, tag: AgentMention, chosen?: ChosenDestination) => {
    const inserted = insertAgentMention(draft, range, tag);
    if (chosen !== undefined) labels?.remember(formatAgentMention(tag), chosen);
    input.onDraftChange(inserted.draft, inserted.caret);
    close(inserted.caret);
  };
  const renderAgentChip =
    groups === undefined && read === undefined
      ? undefined
      : (
          match: AgentMentionMatch,
          locate: () => { readonly start: number; readonly end: number },
        ) => {
          const destination = match.tag.destination;
          const chosen = labels?.destinations?.get(match.text);
          const computer =
            chosen?.computer ??
            catalog?.computers.find((item) => item.memberId === destination?.member);
          return (
            <Suspense
              fallback={
                <span className="composer-chip__label">
                  @{match.tag.kind === "model" ? match.tag.modelId : match.tag.kind}
                </span>
              }
            >
              <AgentMentionChip
                groups={groups ?? []}
                approved={host.lastCatalog}
                extra={more.lastCatalog}
                tag={match.tag}
                chosen={chosen}
                computerName={computer?.name}
                onActivate={() =>
                  begin({
                    ...locate(),
                    initial: match.tag,
                    ...(destination === undefined
                      ? {}
                      : {
                          computer: computer ?? {
                            memberId: destination.member,
                            name: `Computer ${destination.member.slice(-6)}`,
                          },
                        }),
                  })
                }
              />
            </Suspense>
          );
        };

  const rows: Array<AtMenuRow> = [];
  if (token !== undefined && (catalog !== undefined || host.pending)) {
    const start = token.start;
    const caret = start + 1 + token.query.length;
    const rest = atMentionTail(draft, caret);
    const word = (token.query + rest).toLowerCase();
    const range = { start, end: caret + rest.length, caret };
    // Keep typing in the prompt through @model, e.g. for @models/schema.ts.
    if (word !== "" && "model".startsWith(word)) {
      rows.push({
        id: "subagent-model",
        title: "@model",
        meta: "Choose an agent’s provider, model and reasoning",
        icon: "model",
        choose: () => begin(range),
      });
    }
    if (catalog !== undefined) {
      const limit = word === "" ? 12 : 48;
      for (const choice of agentMentionChoices(catalog, word, limit)) {
        if (choice.kind === "computer") {
          rows.push({
            id: `computer:${choice.memberId}`,
            title: choice.name,
            meta: "Linked computer",
            icon: "computer",
            choose: () => begin({ ...range, computer: choice }),
          });
        } else {
          const isModel = choice.kind === "model";
          rows.push({
            id: `${choice.kind}:${choice.providerInstanceId}/${isModel ? choice.modelId : ""}`,
            title: isModel ? choice.modelName : choice.providerName,
            meta: isModel
              ? formatAgentMentionAccountMeta(choice)
              : formatAgentMentionProviderRowMeta(choice),
            icon: "model",
            provider: { driverKind: choice.driverKind, name: choice.providerName },
            choose: () => {
              if (isModel && choice.reasoningValues.length) begin({ ...range, model: choice });
              else insert(range, agentMentionFromChoice(choice));
            },
          });
        }
      }
    }
  }
  return {
    rows,
    pending: host.pending || more.pending,
    renderAgentChip,
    modelPicker:
      picker === undefined
        ? undefined
        : {
            picker,
            catalog,
            pending: host.pending || more.pending,
            read,
            onSearch: setFilter,
            onChoose: (tag: AgentMention, chosen?: ChosenDestination) =>
              insert(picker, tag, chosen),
            onDismiss: () => close(picker.caret ?? picker.end),
          },
  };
}
