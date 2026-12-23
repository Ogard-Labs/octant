import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { useFirstSendDisk } from "./firstSend.test-fixtures";
import { pendingFirstSends } from "./firstSendStore";
import { useDraftStayStarts } from "./useDraftStayStarts";
import {
  createNewTaskDrafts,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  newThreadDraftScope,
  useNewTaskPrompt,
} from "./useNewTaskPrompt";

const disk = useFirstSendDisk(crypto.randomUUID(), crypto.randomUUID());

it.each(["unchanged", "edited", "retagged"] as const)(
  "leaves one interrupted start when its %s composer unmounts during reservation",
  async (state) => {
    const scope = newThreadDraftScope("code");
    const prompt = "Check the report";
    const images = [new File(["report"], "report.png", { type: "image/png" })];
    const host = Promise.withResolvers<string>();
    const firstSendHost = vi.fn(() => host.promise);
    const drafts = { ...createNewTaskDrafts("window"), firstSendHost };
    const chip = {
      mode: "code" as const,
      threadId: crypto.randomUUID(),
      title: "First thread",
      placementLabel: "Project",
    };
    drafts.write(scope, prompt);
    drafts.writeImages(scope, images);
    drafts.writeMentionChips(scope, [chip]);
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value={scope}>
          {children}
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>
    );
    const composer = renderHook(() => useDraftStayStarts({ prompt, providerGroups: [] }), {
      wrapper,
    });
    const run = vi.fn(async () => []);
    const clear = vi.fn();
    act(() => {
      composer.result.current.enqueue({ mode: "code", prompt, images, clear }, run);
    });
    await waitFor(() => expect(firstSendHost).toHaveBeenCalledOnce());
    composer.unmount();
    const next = new File(["newer"], "newer.png", { type: "image/png" });
    if (state === "edited") {
      drafts.write(scope, "New draft");
      drafts.writeImages(scope, [next]);
    }
    const replacement = { ...chip, threadId: crypto.randomUUID(), title: "Second thread" };
    if (state === "retagged") drafts.writeMentionChips(scope, [replacement]);
    host.resolve("test-host");
    await waitFor(async () => expect(await pendingFirstSends()).toHaveLength(1));
    expect([...disk.values()]).toMatchObject([
      { draft: { text: prompt, files: images }, firstSend: { phase: "preparing" } },
    ]);
    expect(run).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    const reopened = renderHook(() => useNewTaskPrompt(), { wrapper });
    expect(reopened.result.current[0]).toBe(state === "edited" ? "New draft" : "");
    expect(drafts.readImages(scope)).toEqual(state === "edited" ? [next] : []);
    expect(drafts.readMentionChips(scope)).toEqual(
      state === "unchanged" ? [] : [state === "retagged" ? replacement : chip],
    );
  },
);
