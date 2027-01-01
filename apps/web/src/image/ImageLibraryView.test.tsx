import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import { IMAGE_LIBRARY_SCOPE_ID, type ImageGenerationProfileView } from "@octant/contracts";
import { ImageLibraryView } from "./ImageLibraryView";

function client(): ImageGenerationClient {
  return {
    profiles: vi.fn(async () => ({ profiles: [] })),
    list: vi.fn(async () => ({ jobs: [] })),
    enqueue: vi.fn(),
    get: vi.fn(),
    cancel: vi.fn(),
    artifact: vi.fn(),
    save: vi.fn(),
  } as unknown as ImageGenerationClient;
}

const profile = {
  instanceId: "40000000-0000-4000-8000-000000000001",
  displayName: "OpenAI images",
  kind: "openai-image",
  models: [{ id: "gpt-image-1", displayName: "GPT Image" }],
} as unknown as ImageGenerationProfileView;

describe("ImageLibraryView", () => {
  it("lists the host-wide library under the field for what to make, once a profile exists", async () => {
    const api = client();
    render(<ImageLibraryView client={api} profiles={[profile]} />);

    expect(screen.getByRole("region", { name: "Image generator" })).toBeVisible();
    expect(screen.getByLabelText("Image prompt")).toBeVisible();
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(api.list).toHaveBeenCalledWith(
      expect.objectContaining({ threadKind: "image-library", scopeId: IMAGE_LIBRARY_SCOPE_ID }),
    );
  });

  it("makes nothing until the person asks, then reads the list again", async () => {
    const user = userEvent.setup();
    const api = client();
    vi.mocked(api.enqueue).mockResolvedValue({ id: "job", status: "completed" } as never);
    render(<ImageLibraryView client={api} profiles={[profile]} />);
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1));

    await user.type(screen.getByLabelText("Image prompt"), "a lighthouse");
    expect(api.enqueue).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() => expect(api.enqueue).toHaveBeenCalledTimes(1));
    expect(api.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "a lighthouse", threadKind: "image-library" }),
    );
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  });

  it("offers to add an image profile when none is configured", () => {
    const onOpenSettings = vi.fn();
    render(<ImageLibraryView client={client()} onOpenSettings={onOpenSettings} profiles={[]} />);

    expect(screen.getByRole("status")).toHaveTextContent("No image profile yet");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Add an image model to make images from a prompt.",
    );
    expect(screen.getByRole("button", { name: "Add an image profile" })).toBeVisible();
    expect(screen.queryByLabelText("Image prompt")).not.toBeInTheDocument();
  });

  it("names the Settings page when there is no button to open it", () => {
    render(<ImageLibraryView client={client()} profiles={[]} />);

    expect(screen.getByRole("status")).toHaveTextContent("Settings › Voice, images & video");
  });
});
