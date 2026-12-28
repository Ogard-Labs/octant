import { decodeCodeEvidenceContentId } from "@octant/contracts/checkout-threads";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HostFileView, type HostFileAnswer } from "../checkout/HostFileView";
import { PreviewShell } from "../preview/PreviewShell";
import { buildChunk, buildManifest } from "../preview/previewViewTestModel";
import { ProfileEditor } from "../profile/ProfileEditor";
import { FileDisplayMaskContext, SettingsDisplayMaskContext } from "./displayMask";

vi.mock("../checkout/MonacoEditorAdapter", () => ({
  MonacoEditorAdapter: (props: { ariaLabel: string; value: string; modelUri: string }) => (
    <pre aria-label={props.ariaLabel} data-model={props.modelUri}>
      {props.value}
    </pre>
  ),
}));

describe("Local display scopes", () => {
  it("keeps source lines and original bytes through a cited Markdown preview and its read-only source", async () => {
    const source =
      "# Notes\r\n\r\n[Visit](https://hidden.test/route)\r\n\r\n-----BEGIN PRIVATE KEY-----\r\nmaterial\r\n-----END PRIVATE KEY-----\r\nAddress: private@example.org";
    const bytes = new TextEncoder().encode(source);
    const file: HostFileAnswer = {
      status: "host-file",
      path: "/Users/ada/Journal/Notes.md",
      content: {
        contentId: decodeCodeEvidenceContentId("00000000-0000-4000-8000-000000000999"),
        digest: "a".repeat(64),
        byteLength: bytes.length,
      },
    };
    const read = vi.fn(async () => bytes);
    const preview = (enabled: boolean) => (
      <FileDisplayMaskContext value={{ enabled, identities: ["Journal"] }}>
        <HostFileView file={file} readContent={read} />
      </FileDisplayMaskContext>
    );
    const mounted = render(preview(false));
    expect(await screen.findByRole("link", { name: "Visit" })).toBeVisible();
    mounted.rerender(preview(true));
    expect(screen.getByRole("heading", { name: "Notes" })).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(mounted.container.innerHTML).not.toMatch(/ada|Journal|material|private@|hidden\.test/);
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    const editor = screen.getByLabelText("Editor for /Users/••••/••••/Notes.md, read only");
    expect(editor.textContent?.split("\r\n").slice(-4)).toEqual([
      "••••",
      "••••",
      "••••",
      "Address: ••••",
    ]);
    expect(mounted.container.innerHTML).not.toMatch(/ada|Journal|material|private@|hidden\.test/);
    mounted.rerender(preview(false));
    expect(screen.getByLabelText("Editor for " + file.path + ", read only").textContent).toBe(
      source,
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(bytes)).toEqual(source);
  });

  it("withholds an incomplete text preview and scans across chunk boundaries without changing the target", () => {
    const manifest = buildManifest({ kind: "text", displayName: "private@example.org" });
    const chunks = ["Visit 192.0.", "2.3\nNext"].map((text, sequence) =>
      buildChunk({
        kind: "text",
        sequence,
        isFinal: sequence === 1,
        descriptor: { kind: "text", startLine: 1, endLine: sequence + 1 },
        payload: { kind: "text", text, encoding: "utf-8" },
      }),
    );
    const before = JSON.stringify({ manifest, chunks });
    const preview = (enabled: boolean, ready: boolean) => (
      <FileDisplayMaskContext value={{ enabled }}>
        <PreviewShell
          target={manifest.target}
          model={{
            status: ready ? "ready" : "streaming",
            target: manifest.target,
            manifest,
            manifestKind: "text",
            sourceVersion: manifest.sourceVersion,
            chunks: ready ? chunks : chunks.slice(0, 1),
            canRetry: false,
            canRevealInFinder: true,
            canQuickLook: true,
            canOpenExternally: true,
          }}
        />
      </FileDisplayMaskContext>
    );
    const mounted = render(preview(true, false));
    expect(mounted.container.innerHTML).not.toMatch(/192\.0|private@/);
    mounted.rerender(preview(true, true));
    const pre = screen.getByTestId("preview-viewer-text");
    expect(pre.textContent).toBe("Visit ••••\nNext");
    mounted.rerender(preview(false, true));
    expect(screen.getByTestId("preview-viewer-text")).toBe(pre);
    expect(pre.textContent).toBe("Visit 192.0.2.3\nNext");
    expect(screen.getByRole("heading")).toHaveTextContent(manifest.target.displayName);
    expect(JSON.stringify({ manifest, chunks })).toBe(before);
  });

  it("keeps the profile draft across a temporary display mask and never commits placeholders on blur", () => {
    const profile = {
      displayName: "Ada Developer",
      email: "private@example.org",
      accent: "indigo",
      avatar: { kind: "initials" },
    } as const;
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ProfileEditor profile={profile} onChange={onChange} onCommit={onCommit} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    const name = screen.getByLabelText("Name");
    fireEvent.change(name, { target: { value: "New draft " } });
    mounted.rerender(preview(true));
    expect(mounted.container.innerHTML).not.toMatch(/Ada Developer|New draft|private@|>AD</);
    expect(name).toHaveValue("••••");
    fireEvent.blur(name);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    mounted.rerender(preview(false));
    expect(screen.getByLabelText("Name")).toBe(name);
    expect(name).toHaveValue("New draft ");
    expect(screen.getByLabelText("Email (optional)")).toHaveValue(profile.email);
  });
});
