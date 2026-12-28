import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  changeMobileThreadModel,
  encodeMobileModelOptionId,
  keepDeclaredModelOptionValues,
  type MobileModelOption,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type {
  ThreadWithCheckout,
  ProviderModelOptionValues,
  ProviderRegistrySnapshot,
  ThreadWithFolderGrant,
} from "@octant/contracts";
import {
  buildModelPickerGroups,
  startedCheckoutThreadPickerGroups,
  startedConversationPickerGroups,
} from "@octant/domain";
import { selectableModelSettings } from "../modelSettings";
import { modelOptionForThread } from "./pendingAttachments";
import { runMutation } from "./runMutation";
import type { LiveRefreshOutcome, ThreadHookInput } from "./threadTypes";
import { t } from "../../language/translate";

type Subject =
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly thread: ThreadWithFolderGrant;
      readonly started: boolean;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly thread: ThreadWithCheckout;
      readonly started: boolean;
    };

export interface ModelDraft {
  readonly transport: MobileRemoteTransport;
  readonly identity: string;
  readonly version: number;
  readonly selectedId: string | undefined;
  readonly values: ProviderModelOptionValues;
}

/** A staged pick never changes what the composer says or what the next turn will use. */
export function useThreadModelPicker(
  input: Pick<ThreadHookInput, "transport" | "gate" | "guard" | "ui"> & {
    readonly identity: string | undefined;
    readonly subject: Subject | undefined;
    readonly enabled: boolean;
    readonly onServer: boolean | undefined;
    readonly options: ReadonlyArray<MobileModelOption>;
    readonly catalog: ProviderRegistrySnapshot | undefined;
    readonly refresh: () => Promise<LiveRefreshOutcome | undefined>;
  },
) {
  const { transport, identity, subject, gate, guard, ui, catalog, options, onServer } = input;
  const mode = subject?.mode;
  const thread = subject?.thread;
  const started = subject?.started;
  const [draft, setDraft] = useState<ModelDraft>();
  const applying = useRef<string | undefined>(undefined);
  const choices = useMemo(() => {
    if (
      mode === undefined ||
      thread === undefined ||
      catalog === undefined ||
      onServer === undefined
    )
      return [];
    const groups = buildModelPickerGroups({
      mode,
      instances: catalog.instances,
      observedByInstance: new Map(catalog.observedStates.map((state) => [state.instanceId, state])),
      providerOrder: catalog.defaults.providerOrder,
      hiddenModels: catalog.defaults.hiddenModels,
    });
    const selection = { providerInstanceId: thread.providerInstanceId, modelId: thread.modelId };
    const available = !started
      ? groups
      : mode === THREAD_ROUTE.folder
        ? startedConversationPickerGroups(groups, selection)
        : startedCheckoutThreadPickerGroups(groups, selection);
    const byId = new Map(options.map((option) => [option.id, option]));
    return available.flatMap((group) => {
      if (
        onServer &&
        group.runtime !== "octant-harness" &&
        !(mode === THREAD_ROUTE.checkout && group.serverPlacement === "supported")
      )
        return [];
      return group.sections.flatMap((section) =>
        section.models.flatMap(({ model, unavailableReason }) => {
          const choice = byId.get(encodeMobileModelOptionId(group.instance.id, model.id));
          return choice === undefined || unavailableReason !== undefined ? [] : [choice];
        }),
      );
    });
  }, [catalog, mode, onServer, options, started, thread]);
  const current = thread === undefined ? undefined : modelOptionForThread(choices, thread);
  const active =
    thread?.lifecycle === "active" &&
    thread.completedAt === undefined &&
    (subject?.mode === THREAD_ROUTE.folder
      ? subject.thread.completionConfirmed !== true
      : subject?.thread.markedDoneAt === undefined);
  const alternatives = choices.some((choice) => choice !== current);
  const canOpen =
    input.enabled &&
    gate.allowProductMutations &&
    active &&
    (alternatives || selectableModelSettings(current?.settings).length > 0);
  const sameThread =
    draft !== undefined && draft.transport === transport && draft.identity === identity;
  const visible = sameThread && canOpen && draft.version === thread?.version;

  useEffect(() => {
    if (draft === undefined || visible) return;
    setDraft(undefined);
    if (sameThread && draft.version !== thread?.version)
      ui.setError(t("The thread changed. Open the model picker again."));
  }, [draft, sameThread, thread?.version, ui, visible]);

  const selected = choices.find((choice) => choice.id === draft?.selectedId);
  const values = keepDeclaredModelOptionValues(selected?.settings, draft?.values);
  const original = keepDeclaredModelOptionValues(current?.settings, thread?.modelOptionValues);
  const changed =
    selected !== current ||
    selected?.settings?.some(({ id }) => original[id] !== values[id]) === true;
  const applyDisabled = !visible || selected === undefined || !changed;
  const apply = async () => {
    if (
      applyDisabled ||
      transport === undefined ||
      identity === undefined ||
      mode === undefined ||
      thread === undefined ||
      applying.current === identity ||
      !guard.isSelected(identity)
    )
      return false;
    let confirmed = false;
    applying.current = identity;
    setDraft(undefined);
    try {
      await runMutation({
        gate,
        guard,
        identity,
        ui,
        failure: t("Check the thread before trying to change its model again."),
        run: async () => {
          const result = await changeMobileThreadModel({
            transport,
            mode,
            thread,
            model: selected,
            values,
          });
          // A refusal can mean a newer version, and a lost answer can still mean a saved change.
          if (guard.isSelected(identity)) await input.refresh();
          return result;
        },
        onDone: (result) => {
          if (result.status === "changed") confirmed = true;
          else ui.setError(result.message);
        },
      });
      return confirmed;
    } finally {
      if (applying.current === identity) applying.current = undefined;
    }
  };

  return {
    inactive: thread !== undefined && !active,
    draft: visible ? draft : undefined,
    restore: (saved: ModelDraft) => {
      if (!canOpen || saved.transport !== transport || saved.identity !== identity) return false;
      if (saved.version !== thread?.version) {
        ui.setError(t("The thread changed. Open the model picker again."));
        return false;
      }
      const choice = choices.find((option) => option.id === saved.selectedId);
      if (saved.selectedId !== undefined && choice === undefined) return false;
      setDraft({ ...saved, values: keepDeclaredModelOptionValues(choice?.settings, saved.values) });
      return true;
    },
    open:
      !canOpen || transport === undefined || identity === undefined || thread === undefined
        ? undefined
        : () =>
            setDraft({
              transport,
              identity,
              version: thread.version,
              selectedId: current?.id,
              values: original,
            }),
    sheet: {
      visible,
      settingsOnly: !alternatives,
      options: choices,
      selectedId: selected?.id,
      handoff:
        started &&
        selected !== undefined &&
        selected.providerInstanceId !== String(thread?.providerInstanceId),
      settings: selected?.settings,
      values,
      onClose: () => setDraft(undefined),
      onSelect: (id: string) => {
        const next = choices.find((choice) => choice.id === id);
        if (next === undefined) return;
        setDraft((old) =>
          old === undefined
            ? old
            : {
                ...old,
                selectedId: id,
                values: keepDeclaredModelOptionValues(next.settings, old.values),
              },
        );
      },
      onChangeValue: (id: string, value: string | undefined) => {
        setDraft((old) => {
          if (old === undefined) return old;
          const next = { ...old.values };
          if (value === undefined) delete next[id];
          else next[id] = value;
          return { ...old, values: next };
        });
      },
      onApply: apply,
      applyDisabled,
    },
  };
}
