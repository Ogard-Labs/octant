import { defaultDraftScope } from "./threadDraftScopes";
import { MAX_TURN_ATTACHMENT_TOTAL_BYTES } from "@octant/contracts";
import { useContext, useEffect, type RefObject } from "react";
import type { ComposerInputElement } from "./ComposerInput";
import type { ComposerExtensionSelection } from "./composerExtensionSelection";
import {
  composerStashContextValues,
  type ComposerStashContext,
  type ComposerStashTarget,
  type ComposerStashTodo,
} from "./composerStashDraft";
import { applyComposerCaret, type ComposerDraftMode } from "./composerThreadDraftStore";
import { loadNewThreadDraftStore, NewThreadDraftContext } from "./newThreadDrafts";
import {
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  newThreadDraftScope,
  useNewTaskAccessMode,
  useNewTaskTypedScope,
  type NewTaskCreateFromSelection,
} from "./useNewTaskPrompt";
import type { ComposerStashBinding } from "./useComposerStash";
import type { ThreadMentionChip } from "../folderless/ThreadMentionPicker";

export interface ComposerStashSource {
  readonly current: NewTaskCreateFromSelection | undefined;
  readonly change: (source: NewTaskCreateFromSelection | undefined) => void;
}

export interface ComposerStashTodoSource {
  readonly current: ComposerStashTodo | undefined;
  readonly canRestore: (todo: ComposerStashTodo) => boolean | Promise<boolean>;
  readonly change: (todo: ComposerStashTodo | undefined) => void;
  readonly seed?: string | undefined;
}

interface ComposerStashSelection<Value> {
  readonly current: ReadonlyArray<Value>;
  readonly change: (values: ReadonlyArray<Value>) => void;
}

export function useNewTaskComposerStash(options: {
  readonly mode: ComposerDraftMode;
  readonly host: string | undefined;
  readonly projectId: string | undefined;
  readonly prompt: string;
  readonly textarea: RefObject<ComposerInputElement | HTMLInputElement | null>;
  readonly setPrompt: (prompt: string) => void;
  readonly busy: boolean;
  readonly files?:
    | (ComposerStashSelection<File> &
        Pick<ComposerStashTarget, "attachmentLimit" | "attachmentByteLimit" | "readsImages">)
    | undefined;
  readonly threads?: ComposerStashSelection<ThreadMentionChip> | undefined;
  readonly extensions?:
    | (ComposerStashSelection<ComposerExtensionSelection> & {
        readonly scopeKey: string;
      })
    | undefined;
  readonly source?: ComposerStashSource | undefined;
  readonly todo?: ComposerStashTodoSource | undefined;
  readonly link?: ComposerStashBinding["link"];
}): ComposerStashBinding {
  const draftScope = useContext(NewTaskDraftScopeContext);
  // The scope the prompt's composer notes its typing under, so a stash and a
  // restore of the draft carry that note.
  const typedScope = useNewTaskTypedScope();
  const drafts = useContext(NewTaskDraftsContext);
  const [access, pickAccess] = useNewTaskAccessMode();
  // New thread's own draft, as opposed to a Project page's or a welcome's
  // composer: it is the one Save draft keeps and the sidebar's Saved drafts list.
  const newThread = useContext(NewThreadDraftContext);
  const newThreadDraft =
    newThread !== undefined && draftScope === newThreadDraftScope(options.mode)
      ? newThread
      : undefined;
  // Loaded with the window's draft, the store lets keeping the draft run in
  // the turn of the press that asks for it (see loadNewThreadDraftStore).
  const keepsWindowDraft = newThreadDraft !== undefined;
  useEffect(() => {
    if (keepsWindowDraft) void loadNewThreadDraftStore().catch(() => undefined);
  }, [keepsWindowDraft]);
  // A picture can already have a chip while it is being resized. Saving
  // its original bytes could leave a draft that refuses to reopen.
  const files = options.files;
  const oversized =
    files !== undefined &&
    (files.current.some((file) => file.size > files.attachmentByteLimit) ||
      files.current.reduce((size, file) => size + file.size, 0) > MAX_TURN_ATTACHMENT_TOTAL_BYTES);
  const parts: ComposerStashContext[] = [
    ...(options.source?.current === undefined
      ? []
      : [{ kind: "create-from" as const, value: options.source.current }]),
    ...(options.todo?.current === undefined
      ? []
      : [{ kind: "todo" as const, value: options.todo.current }]),
    ...(options.threads?.current.map((value) => ({ kind: "thread" as const, value })) ?? []),
    ...(options.extensions?.current.map((value) => ({ kind: "extension" as const, value })) ?? []),
  ];
  return {
    typedScope,
    pendingDiscard: drafts?.pendingDiscard(draftScope ?? defaultDraftScope(options.mode)),
    link: options.link,
    target: {
      location: {
        host: options.host ?? "local",
        mode: options.mode,
        projectId: options.projectId ?? null,
        composerId: draftScope ?? defaultDraftScope(options.mode),
        threadId: null,
        windowId: drafts?.windowId,
        extensionScope: options.extensions?.scopeKey,
      },
      todoSeed: options.todo?.seed,
      attachmentLimit: options.files?.attachmentLimit ?? 0,
      attachmentByteLimit: options.files?.attachmentByteLimit ?? 0,
      readsImages: options.files?.readsImages ?? false,
      context: [
        ...(options.source === undefined ? [] : ["create-from" as const]),
        ...(options.todo === undefined ? [] : ["todo" as const]),
        ...(options.threads === undefined ? [] : ["thread" as const]),
        ...(options.extensions === undefined ? [] : ["extension" as const]),
      ],
    },
    draft: {
      text: options.prompt,
      caret: options.textarea.current?.selectionStart ?? options.prompt.length,
      files: options.files?.current ?? [],
      context: parts,
      access,
    },
    readCaret: () => options.textarea.current?.selectionStart ?? undefined,
    ...(newThreadDraft === undefined ? {} : { newThreadDraft }),
    unavailable: oversized
      ? "Wait for the attachments to finish resizing before moving the draft."
      : options.busy
        ? "Wait for the current composer action before moving the draft."
        : undefined,
    prepare: async (draft) => {
      const todo = composerStashContextValues(draft, "todo")[0];
      if (todo !== undefined && (await options.todo?.canRestore(todo)) !== true) {
        return {
          kind: "refused",
          reason: "Open the original to-do list and make sure the to-do is still open.",
        };
      }
      return {
        kind: "ready",
        apply: () => {
          options.files?.change(draft.files);
          options.threads?.change(composerStashContextValues(draft, "thread"));
          options.extensions?.change(composerStashContextValues(draft, "extension"));
          options.source?.change(composerStashContextValues(draft, "create-from")[0]);
          if (todo !== options.todo?.current) options.todo?.change(todo);
          pickAccess(draft.access);
          options.setPrompt(draft.text);
          window.requestAnimationFrame(() => {
            const composer = options.textarea.current;
            // Keys typed before this frame have placed the caret themselves.
            // Put back at the draft's caret, a key typed as soon as Save draft
            // emptied the composer ended up behind the rest: "idy the READMET",
            // in Chromium as well as in the tests.
            if (composer?.value !== draft.text) return;
            applyComposerCaret(composer, draft.caret, draft.text.length);
          });
        },
      };
    },
  };
}
