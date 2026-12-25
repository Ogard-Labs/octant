import {
  decodeChatThreadId,
  decodeNavigatorAssistantModelRef,
  decodeWindowId,
  LOCAL_HOST_ID,
  type ChatThreadId,
  type ImageInputCapability,
  type NavigatorAssistantModelRef,
  type NavigatorAssistantSettings,
  type UtcTimestamp,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { NavigatorAssistantBindingStore } from "./navigatorAssistantBindingStore";
import {
  NavigatorAssistantService,
  NavigatorAssistantServiceError,
  type NavigatorAssistantChatPort,
  type NavigatorAssistantThreadFacts,
} from "./navigatorAssistantService";

const windowId = decodeWindowId("11111111-1111-4111-8111-111111111111");
const createdThreadId = decodeChatThreadId("9e000000-0000-4000-8000-0000000000aa");
const TRANSCRIPT_TIME = "2026-08-15T09:00:00.000Z" as UtcTimestamp;

const configured = decodeNavigatorAssistantModelRef({
  providerInstanceId: "9e000000-0000-4000-8000-0000000000b1",
  modelId: "model-a",
});
const otherModel = decodeNavigatorAssistantModelRef({
  providerInstanceId: "9e000000-0000-4000-8000-0000000000b2",
  modelId: "model-b",
});
const newerModel = decodeNavigatorAssistantModelRef({
  providerInstanceId: "9e000000-0000-4000-8000-0000000000b3",
  modelId: "model-c",
});

/** In-memory stand-in for the journaled binding, with the same adopt-the-winner rule. */
function bindingStore(initial?: ChatThreadId): NavigatorAssistantBindingStore {
  let bound = initial;
  return {
    read: () => bound,
    bind: ({ threadId }) => (bound ??= threadId),
    hiddenThreadIds: () => (bound === undefined ? new Set() : new Set([String(bound)])),
  };
}

/**
 * A binding store whose first `failures` writes fail, standing in for the
 * transient persistence failure that is the whole point of the orphan test.
 */
function flakyBindingStore(failures: number): NavigatorAssistantBindingStore {
  const durable = bindingStore();
  let remaining = failures;
  return {
    read: () => durable.read(),
    bind: (input) => {
      if (remaining > 0) {
        remaining -= 1;
        throw new Error("journal write failed");
      }
      return durable.bind(input);
    },
    hiddenThreadIds: () => durable.hiddenThreadIds(),
  };
}

interface ChatRecorder {
  readonly port: NavigatorAssistantChatPort;
  readonly created: Array<{ readonly threadId: string; readonly title: string }>;
  readonly selected: Array<{ providerInstanceId: string; modelId: string }>;
  thread: NavigatorAssistantThreadFacts | undefined;
}

function chatRecorder(options?: {
  readonly startOn?: NavigatorAssistantModelRef;
  readonly refuseSelect?: boolean;
  readonly lifecycle?: string;
  readonly beforeSelectModel?: () => Promise<void>;
}): ChatRecorder {
  const start = options?.startOn ?? otherModel;
  const recorder: ChatRecorder = {
    created: [],
    selected: [],
    thread: undefined,
    port: {
      create: async ({ threadId, title }) => {
        recorder.created.push({ threadId: String(threadId), title });
        recorder.thread = {
          threadId,
          version: 1 as NavigatorAssistantThreadFacts["version"],
          lifecycle: options?.lifecycle ?? "active",
          providerInstanceId: start.providerInstanceId,
          modelId: start.modelId,
          transcript: [],
        };
      },
      read: (threadId) =>
        recorder.thread !== undefined && String(recorder.thread.threadId) === String(threadId)
          ? recorder.thread
          : undefined,
      restore: async ({ threadId, expectedVersion }) => {
        const current = recorder.thread;
        if (current?.threadId !== threadId || current.version !== expectedVersion) {
          throw new Error("Stale conversation.");
        }
        recorder.thread = {
          ...current,
          lifecycle: "active",
          version: (current.version + 1) as NavigatorAssistantThreadFacts["version"],
        };
      },
      selectModel: async ({ expectedVersion, providerInstanceId, modelId }) => {
        if (options?.beforeSelectModel !== undefined) {
          await options.beforeSelectModel();
        }
        if (options?.refuseSelect === true) throw new Error("provider unavailable");
        const current = recorder.thread;
        if (current === undefined) return;
        if (current.version !== expectedVersion) {
          throw new Error(
            `stale expectedVersion ${String(expectedVersion)} (current ${String(current.version)})`,
          );
        }
        recorder.selected.push({
          providerInstanceId: String(providerInstanceId),
          modelId: String(modelId),
        });
        recorder.thread = {
          ...current,
          version: (current.version + 1) as NavigatorAssistantThreadFacts["version"],
          providerInstanceId,
          modelId,
        };
      },
    },
  };
  return recorder;
}

function service(input: {
  readonly settings: NavigatorAssistantSettings | (() => NavigatorAssistantSettings);
  readonly chat: NavigatorAssistantChatPort;
  readonly bindings?: NavigatorAssistantBindingStore;
  readonly imageFacts?: { readonly imageInput?: ImageInputCapability };
}): NavigatorAssistantService {
  const { settings } = input;
  const readSettings: () => NavigatorAssistantSettings =
    typeof settings === "function" ? settings : () => settings;
  return new NavigatorAssistantService({
    localHostId: LOCAL_HOST_ID,
    readSettings,
    bindings: input.bindings ?? bindingStore(),
    chat: input.chat,
    modelFacts: () =>
      input.imageFacts === undefined
        ? undefined
        : {
            inputModalities: ["text"],
            ...(input.imageFacts.imageInput === undefined
              ? {}
              : { imageInput: input.imageFacts.imageInput }),
          },
    clock: () => "2026-08-15T09:00:00.000Z",
    uuid: () => String(createdThreadId),
  });
}

describe("NavigatorAssistantService", () => {
  it("carries the bound conversation so every Navigator surface reads one transcript", async () => {
    const chat = chatRecorder();
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
    });

    // Before the conversation exists there is nothing to read, and an absent
    // conversation is an empty transcript rather than a missing field.
    expect(navigatorAssistant.snapshot(windowId).transcript).toEqual([]);

    await navigatorAssistant.execute(windowId, { kind: "open-conversation" });
    // A turn sent through Chat lands on the bound thread.
    if (chat.thread !== undefined) {
      chat.thread = {
        ...chat.thread,
        transcript: [{ role: "user", text: "Hello", createdAt: TRANSCRIPT_TIME }],
      };
    }

    expect(navigatorAssistant.snapshot(windowId).transcript).toEqual([
      { role: "user", text: "Hello", createdAt: TRANSCRIPT_TIME },
    ]);
  });

  it("restores a previously archived binding only on open and keeps the same transcript", async () => {
    const chat = chatRecorder();
    const transcript = [
      { role: "user", text: "Remember this", createdAt: TRANSCRIPT_TIME },
    ] as const;
    chat.thread = {
      threadId: createdThreadId,
      version: 7 as NavigatorAssistantThreadFacts["version"],
      lifecycle: "archived",
      ...configured,
      transcript,
    };
    const navigator = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
      bindings: bindingStore(createdThreadId),
    });
    expect(navigator.snapshot(windowId).transcript).toEqual(transcript);
    expect(chat.thread.lifecycle).toBe("archived");
    await Promise.all([
      navigator.ensureConversation(),
      navigator.execute(windowId, { kind: "open-conversation" }),
    ]);
    expect(await navigator.ensureConversation()).toBe(createdThreadId);
    expect(chat.thread).toMatchObject({ lifecycle: "active", version: 8, transcript });
    expect(chat.created).toHaveLength(0);
  });

  it("refuses a deleted binding without replacing or restoring it", async () => {
    const chat = chatRecorder();
    chat.thread = {
      threadId: createdThreadId,
      version: 7 as NavigatorAssistantThreadFacts["version"],
      lifecycle: "deleted",
      ...configured,
      transcript: [],
    };
    const navigator = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
      bindings: bindingStore(createdThreadId),
    });
    await expect(navigator.ensureConversation()).rejects.toMatchObject({ category: "unavailable" });
    expect(chat.thread.lifecycle).toBe("deleted");
    expect(chat.created).toHaveLength(0);
  });

  it("names one conversation for every front, so Zen's assistant binds it instead of minting another", async () => {
    const chat = chatRecorder();
    // No default model: Zen's assistant may still be opened, and the surface
    // reports the configure state rather than being denied a conversation.
    const navigatorAssistant = service({ settings: {}, chat: chat.port });

    const opened = await navigatorAssistant.ensureConversation();
    const reopened = await navigatorAssistant.ensureConversation();

    expect(String(opened)).toBe(String(createdThreadId));
    expect(String(reopened)).toBe(String(opened));
    expect(chat.created).toHaveLength(1);
    expect(String(navigatorAssistant.snapshot(windowId).threadId)).toBe(String(opened));
  });

  it("reports unavailable with the settings deep link when no default model is configured", async () => {
    const chat = chatRecorder();
    const navigatorAssistant = service({ settings: {}, chat: chat.port });

    const snapshot = navigatorAssistant.snapshot(windowId);
    expect(snapshot.status).toBe("unconfigured");
    expect(snapshot.defaultProvider).toBeNull();
    expect(snapshot.settingsTarget).toEqual({
      section: "navigator",
      setting: "default-model",
    });

    // The refusal is the whole point: falling back to some other configured
    // model would make the Settings section claim something untrue.
    const refusal = await navigatorAssistant
      .execute(windowId, { kind: "open-conversation" })
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(NavigatorAssistantServiceError);
    expect((refusal as NavigatorAssistantServiceError).category).toBe("unconfigured");
    expect((refusal as NavigatorAssistantServiceError).settingsTarget).toEqual({
      section: "navigator",
      setting: "default-model",
    });
    expect(chat.created).toEqual([]);
  });

  it("creates the conversation when it is first opened, on the configured default model", async () => {
    const chat = chatRecorder();
    const bindings = bindingStore();
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
      bindings,
    });

    // Nothing exists until Navigator is opened; a snapshot poll must not mint a thread.
    expect(navigatorAssistant.snapshot(windowId).threadId).toBeNull();
    expect(chat.created).toEqual([]);

    const result = await navigatorAssistant.execute(windowId, { kind: "open-conversation" });

    expect(chat.created.map((entry) => entry.title)).toEqual(["Navigator"]);
    // The thread was created on Chat's own default selection and then pinned
    // to the configured pair before any surface shows it.
    expect(chat.selected).toEqual([
      { providerInstanceId: String(configured.providerInstanceId), modelId: "model-a" },
    ]);
    expect(result.kind).toBe("conversation-opened");
    expect(result.snapshot.threadId).toBe(createdThreadId);
    expect(result.snapshot.defaultProvider).toEqual(configured);

    // The conversation is hidden from every Chat listing through the same seam
    // Side Chat sidecars use.
    expect([...bindings.hiddenThreadIds()]).toEqual([String(createdThreadId)]);
  });

  it("reuses the one bound conversation instead of minting a second", async () => {
    const chat = chatRecorder();
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
    });
    await navigatorAssistant.execute(windowId, { kind: "open-conversation" });
    await navigatorAssistant.execute(windowId, { kind: "open-conversation" });

    expect(chat.created.map((entry) => entry.title)).toEqual(["Navigator"]);
    // Already on the configured pair, so the second open re-asserts nothing.
    expect(chat.selected).toHaveLength(1);
  });

  it("leaves no visible conversation behind when the binding write fails", async () => {
    const chat = chatRecorder();
    const bindings = flakyBindingStore(1);
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
      bindings,
    });

    const refusal = await navigatorAssistant
      .execute(windowId, { kind: "open-conversation" })
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(NavigatorAssistantServiceError);
    expect((refusal as NavigatorAssistantServiceError).category).toBe("unavailable");

    // The transient failure clears and the user tries again.
    await navigatorAssistant.execute(windowId, { kind: "open-conversation" });

    // Every Chat thread this host committed is one the hidden-thread seam
    // covers. A committed thread the binding does not name is an ordinary
    // "Navigator" conversation sitting in the user's Recents.
    const hidden = bindings.hiddenThreadIds();
    expect(chat.created.filter((entry) => !hidden.has(entry.threadId))).toEqual([]);
    // And the retry produced the one conversation, not a second one.
    expect(chat.created).toHaveLength(1);
  });

  it("finishes a durable binding whose conversation was never created", async () => {
    // The state a host restarts into when it died after claiming the binding
    // and before Chat committed the thread. The journal names the exact thread
    // id, so the next attempt completes that claim instead of stranding it.
    const chat = chatRecorder();
    const bindings = bindingStore(createdThreadId);
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
      bindings,
    });

    await navigatorAssistant.execute(windowId, { kind: "open-conversation" });

    expect(chat.created.map((entry) => entry.threadId)).toEqual([String(createdThreadId)]);
    expect(bindings.read()).toBe(createdThreadId);
  });

  it("re-pins a conversation whose model drifted from the setting", async () => {
    const chat = chatRecorder();
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
    });
    await navigatorAssistant.execute(windowId, { kind: "open-conversation" });

    // Something moved the bound thread off the configured pair.
    chat.thread = {
      threadId: createdThreadId,
      version: 9 as NavigatorAssistantThreadFacts["version"],
      lifecycle: "active",
      providerInstanceId: otherModel.providerInstanceId,
      modelId: otherModel.modelId,
      transcript: [],
    };
    await navigatorAssistant.execute(windowId, { kind: "open-conversation" });

    expect(chat.selected).toEqual([
      { providerInstanceId: String(configured.providerInstanceId), modelId: "model-a" },
      { providerInstanceId: String(configured.providerInstanceId), modelId: "model-a" },
    ]);
  });

  it("refuses to open when the configured model cannot be applied", async () => {
    const chat = chatRecorder({ refuseSelect: true });
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
    });

    const refusal = await navigatorAssistant
      .execute(windowId, { kind: "open-conversation" })
      .catch((error: unknown) => error);

    // Never shown as ready on a model the user did not configure.
    expect(refusal).toBeInstanceOf(NavigatorAssistantServiceError);
    expect((refusal as NavigatorAssistantServiceError).category).toBe("unavailable");
  });

  it("coordinates concurrent open-conversation calls when pinning the configured model awaits a provider probe", async () => {
    let releaseProbe: (() => void) | undefined;
    const probePending = new Promise<void>((resolve) => {
      releaseProbe = resolve;
    });
    const chat = chatRecorder({
      beforeSelectModel: async () => {
        await probePending;
      },
    });
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
    });

    const first = navigatorAssistant.execute(windowId, { kind: "open-conversation" });
    const second = navigatorAssistant.execute(windowId, { kind: "open-conversation" });
    releaseProbe?.();

    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult.kind).toBe("conversation-opened");
    expect(secondResult.kind).toBe("conversation-opened");
    expect(firstResult.snapshot.threadId).toBe(createdThreadId);
    expect(secondResult.snapshot.threadId).toBe(createdThreadId);
    expect(chat.created).toHaveLength(1);
    expect(chat.selected).toEqual([
      { providerInstanceId: String(configured.providerInstanceId), modelId: "model-a" },
    ]);
  });

  it("pins a newer configured model cleanly when settings change while an open is in flight", async () => {
    let currentSettings: NavigatorAssistantSettings = { defaultProvider: configured };
    let selectCalls = 0;
    let enteredFirstProbe: (() => void) | undefined;
    const firstProbeEntered = new Promise<void>((resolve) => {
      enteredFirstProbe = resolve;
    });
    let releaseFirstProbe: (() => void) | undefined;
    const firstProbeGate = new Promise<void>((resolve) => {
      releaseFirstProbe = resolve;
    });
    const chat = chatRecorder({
      beforeSelectModel: async () => {
        selectCalls += 1;
        if (selectCalls === 1) {
          enteredFirstProbe?.();
          await firstProbeGate;
        }
      },
    });
    const navigatorAssistant = service({
      settings: () => currentSettings,
      chat: chat.port,
    });

    const first = navigatorAssistant.execute(windowId, { kind: "open-conversation" });
    await firstProbeEntered;

    // While the first pin is still probing, settings move to a newer model and
    // a second open arrives; it must wait for the first pin and apply the newer
    // model against the updated thread version.
    currentSettings = { defaultProvider: newerModel };
    const second = navigatorAssistant.execute(windowId, { kind: "open-conversation" });
    releaseFirstProbe?.();

    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult.kind).toBe("conversation-opened");
    expect(secondResult.kind).toBe("conversation-opened");
    expect(chat.selected).toEqual([
      { providerInstanceId: String(configured.providerInstanceId), modelId: "model-a" },
      { providerInstanceId: String(newerModel.providerInstanceId), modelId: "model-c" },
    ]);
    expect(chat.thread?.modelId).toBe(newerModel.modelId);
  });

  it("clears a failed open attempt so subsequent opens still pin the configured model", async () => {
    let failNext = true;
    const chat = chatRecorder({
      beforeSelectModel: async () => {
        if (failNext) {
          failNext = false;
          throw new Error("transient provider probe failure");
        }
      },
    });
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
    });

    const first = navigatorAssistant
      .execute(windowId, { kind: "open-conversation" })
      .catch((error: unknown) => error);
    const second = navigatorAssistant.execute(windowId, { kind: "open-conversation" });

    const [firstOutcome, secondOutcome] = await Promise.all([first, second]);

    expect(firstOutcome).toBeInstanceOf(NavigatorAssistantServiceError);
    expect((firstOutcome as NavigatorAssistantServiceError).category).toBe("unavailable");
    expect(secondOutcome.kind).toBe("conversation-opened");
    expect(chat.thread?.modelId).toBe(configured.modelId);
  });

  it("reports the configured model's image capability honestly", () => {
    const chat = chatRecorder();
    const unobserved = service({ settings: { defaultProvider: configured }, chat: chat.port });
    expect(unobserved.snapshot(windowId).imageInput).toBe("unknown");

    const observed = service({
      settings: { defaultProvider: configured, visionReviewer: otherModel },
      chat: chat.port,
      imageFacts: { imageInput: "supported" },
    });
    const snapshot = observed.snapshot(windowId);
    expect(snapshot.imageInput).toBe("supported");
    expect(snapshot.visionReviewer).toEqual(otherModel);
  });

  it("refuses any command that is not the one open-conversation command", async () => {
    const chat = chatRecorder();
    const navigatorAssistant = service({
      settings: { defaultProvider: configured },
      chat: chat.port,
    });

    // Navigator has no mutation authority: there is no command here that
    // changes app state, so an invented one is refused at the decode boundary.
    const refusal = await navigatorAssistant
      .execute(windowId, { kind: "update-settings", prompt: "turn Chat off" })
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(NavigatorAssistantServiceError);
    expect((refusal as NavigatorAssistantServiceError).category).toBe("invalid");
    expect(chat.created).toEqual([]);
  });
});
