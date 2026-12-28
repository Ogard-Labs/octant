import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createRoot } from "react-dom/client";
import { FirstSendNotices } from "../composer/FirstSendNotices";
import { createComposerStashStore, withFirstSendDrafts } from "../composer/composerStashStore";
import { beginFirstSend, pendingFirstSends } from "../composer/firstSendStore";
import { createNewTaskDrafts, newThreadDraftScope } from "../composer/useNewTaskPrompt";
import { IconDefaults } from "../ui/IconDefaults";

const store = createComposerStashStore(indexedDB);
const windowId = "interrupted-first-send";
const scope = newThreadDraftScope(THREAD_ROUTE.checkout);
let hostCalls = 0;

async function start() {
  const projectId = crypto.randomUUID();
  const drafts = createNewTaskDrafts(windowId);
  const prompt = "Review this file";
  const images = [new File(["private bytes"], "notes.md", { type: "text/markdown" })];
  drafts.write(scope, prompt);
  drafts.writeImages(scope, images);
  const { revision } = await store.track(
    {
      host: "local",
      mode: THREAD_ROUTE.checkout,
      projectId,
      threadId: null,
      composerId: scope,
      windowId,
    },
    { text: prompt, caret: prompt.length, files: images, context: [] },
  );
  const operationId = crypto.randomUUID();
  const binding = crypto.randomUUID();
  const attempt = await beginFirstSend({
    source: {
      drafts,
      scope,
      prompt,
      images,
      generation: drafts.generation(scope),
      background: false,
    },
    identity: { mode: THREAD_ROUTE.checkout, operationId },
    host: async () => "original-computer",
    providerInstanceId: crypto.randomUUID(),
    projectId,
  });
  await attempt.created(attempt.threadId, binding);
  await attempt.dispatch();
  // Leave the attempt active. Reloading loses the renderer before any acknowledgement.
  return { revision, operationId, binding, projectId, threadId: attempt.threadId };
}

async function read() {
  const records = await withFirstSendDrafts((drafts) => drafts.pending());
  const file = records[0]?.draft.files[0];
  const saved = (await store.list("local")).filter((entry) => entry.source.windowId === windowId);
  return {
    receipts: await pendingFirstSends(),
    hostCalls,
    records: records.length,
    saved: saved.length,
    file: file && { name: file.name, type: file.type, text: await file.text() },
  };
}

function offline(): never {
  hostCalls++;
  throw new Error("Unexpected host call while offline");
}

function show() {
  const stack = document.createElement("div");
  stack.className = "toast-stack";
  document.body.append(stack);
  createRoot(stack).render(
    <IconDefaults>
      <FirstSendNotices
        offline
        clients={{
          host: offline,
          chat: undefined,
          work: { bootstrap: offline },
          turns: { lookupFirstTurn: offline },
          code: { thread: offline },
        }}
        open={offline}
      />
    </IconDefaults>,
  );
}

const interruptedFirstSend = { start, read, show };
declare global {
  interface Window {
    interruptedFirstSend: typeof interruptedFirstSend;
  }
}
window.interruptedFirstSend = interruptedFirstSend;
