import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DesktopContinuationNotice } from "./DesktopContinuationNotice";

const requestId = "10000000-0000-4000-8000-000000000001";
const target = {
  mode: "code",
  threadId: "20000000-0000-4000-8000-000000000002",
  diff: { checkoutId: "30000000-0000-4000-8000-000000000003", path: "app.ts" },
};
const offer = { title: "Build", requestId, destination: "diff" };
function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(offer));
  const onOpen = vi.fn();
  const port = { fetch, baseUrl: "http://127.0.0.1:3100", windowCapability: "window" };
  render(<DesktopContinuationNotice revision={1} port={port} onOpen={onOpen} />);
  return { fetch, onOpen };
}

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
