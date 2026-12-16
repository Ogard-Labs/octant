import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import { DesktopContinuationNotice } from "./DesktopContinuationNotice";

const requestId = "10000000-0000-4000-8000-000000000001";
const target = {
  mode: "code",
  threadId: "20000000-0000-4000-8000-000000000002",
  diff: { checkoutId: "30000000-0000-4000-8000-000000000003", path: "app.ts" },
};
const offer = { title: "Build", requestId, destination: "diff" };
function setup(firstOffer: typeof offer & { readonly hasDraft?: true } = offer) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(firstOffer));
  const onOpen = vi.fn();
  const port = { fetch, baseUrl: "http://127.0.0.1:3100", windowCapability: "window" };
  const notice = (revision: number) => (
    <DesktopContinuationNotice revision={revision} port={port} onOpen={onOpen} />
  );
  const { rerender } = render(notice(1));
  return { fetch, onOpen, nextOffer: () => rerender(notice(2)) };
}

it("shows a new offer even if the previous one kept the desktop draft", async () => {
  const { fetch, nextOffer } = setup({ ...offer, hasDraft: true });
  const draft = { text: "local", caretIndex: 5, stagedDropped: false };
  composerThreadDrafts.write("code", target.threadId, draft);
  try {
    const open = await screen.findByRole("button", { name: "Open with draft" });
    fetch.mockResolvedValueOnce(
      Response.json({ target, title: "Build", projectId: requestId, draftText: "from phone" }),
    );
    fireEvent.click(open);
    await screen.findByText("Your existing draft was kept");
    fetch.mockResolvedValueOnce(
      Response.json({
        ...offer,
        requestId: "10000000-0000-4000-8000-000000000002",
        title: "Next file",
      }),
    );
    nextOffer();
    await screen.findByText("Next file");
    expect(screen.getByRole("button", { name: "Open diff" })).toBeVisible();
    expect(composerThreadDrafts.read("code", target.threadId)?.text).toBe("local");
  } finally {
    composerThreadDrafts.clear("code", target.threadId);
  }
});

it("waits for Open before following the exact checkout file on this computer", async () => {
  const { fetch, onOpen } = setup();
  const button = await screen.findByRole("button", { name: /Open diff/ });
  expect(screen.getByRole("status")).toHaveTextContent("Build");
  expect(onOpen).not.toHaveBeenCalled();
  const result = { target, title: "Build", projectId: requestId };
  fetch.mockResolvedValueOnce(Response.json(result));
  fireEvent.click(button);
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(result));
  expect(screen.queryByRole("status")).toBeNull();
});

it("leaves the workspace alone after dismissal", async () => {
  const { fetch, onOpen } = setup();
  fireEvent.click(await screen.findByRole("button", { name: "Dismiss notification" }));
  expect(screen.queryByRole("status")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
    kind: "dismiss",
    requestId,
  });
  expect(onOpen).not.toHaveBeenCalled();
});

it("reports an expired location without navigating elsewhere", async () => {
  const { fetch, onOpen } = setup();
  const button = await screen.findByRole("button", { name: /Open diff/ });
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  fireEvent.click(button);
  await screen.findByText(/no longer available/i);
  expect(onOpen).not.toHaveBeenCalled();
});
