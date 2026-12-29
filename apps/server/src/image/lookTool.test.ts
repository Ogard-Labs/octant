import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { decodeSandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { configureSandboxRestrictionsAuthority } from "../process/sandboxRuntimePolicy";
import {
  applyProtectedFilesChoice,
  configureSecretGuardLocations,
  currentProtectedFilesChoice,
  secretGuardConfiguration,
} from "../process/secretGuard";
import { createLookTool, LOOK_TOOL_NAME, lookToolForThread } from "./lookTool";

const described = {
  kind: "described" as const,
  text: "A red error under the password field.",
  describedBy: { model: "Haiku 5.5", provider: "Anthropic" },
};

async function folderWithImage() {
  const root = await mkdtemp(join(tmpdir(), "octant-look-"));
  await mkdir(join(root, "shots"));
  await writeFile(join(root, "shots", "login.png"), new Uint8Array([137, 80, 78, 71]));
  const outside = await mkdtemp(join(tmpdir(), "octant-look-outside-"));
  await writeFile(join(outside, "secret.png"), new Uint8Array([1, 2, 3]));
  await symlink(join(outside, "secret.png"), join(root, "shots", "escape.png"));
  return root;
}

const call = (tools: ReturnType<typeof createLookTool>, input: unknown) =>
  tools.execute({ name: LOOK_TOOL_NAME, inputJson: JSON.stringify(input) });

describe("look", () => {
  it("describes an image file inside the thread's folder and names who described it", async () => {
    const folder = await folderWithImage();
    const describe = vi.fn(async () => described);
    const tools = createLookTool({ describe, folder });
    const outcome = await call(tools, { image: "shots/login.png", question: "Any errors?" });
    expect(outcome).toEqual({
      result: {
        image: "login.png",
        described_by: "Haiku 5.5 (Anthropic)",
        description: "A red error under the password field.",
      },
    });
    expect(describe).toHaveBeenCalledWith(
      expect.objectContaining({
        question: "Any errors?",
        image: expect.objectContaining({ name: "login.png", mediaType: "image/png" }),
      }),
    );
  });

  it("refuses .., absolute paths, URLs, and a link that leads out of the folder, reading nothing", async () => {
    const folder = await folderWithImage();
    const describe = vi.fn(async () => described);
    const tools = createLookTool({ describe, folder });
    for (const image of [
      "../outside.png",
      "shots/../../etc/x.png",
      "/etc/passwd.png",
      "https://example.com/a.png",
      "file:///etc/a.png",
      "shots/escape.png",
      "shots/missing.png",
    ]) {
      const outcome = await call(tools, { image });
      expect(outcome.isError, image).toBe(true);
    }
    expect(describe).not.toHaveBeenCalled();
  });

  it("bounds the question and takes nothing but image and question", async () => {
    const tools = createLookTool({ describe: vi.fn(async () => described), folder: "/nowhere" });
    expect((await call(tools, { image: "a.png", question: "x".repeat(501) })).isError).toBe(true);
    expect((await call(tools, { image: "a.png", url: "https://x" })).isError).toBe(true);
  });

  it("looks at an image the thread itself attached, by its id, without a folder", async () => {
    const describe = vi.fn(async () => described);
    const tools = createLookTool({
      describe,
      attachment: async (id) =>
        id === "attachment-1"
          ? { name: "shot.png", mediaType: "image/png", bytes: new Uint8Array([1]) }
          : undefined,
    });
    expect((await call(tools, { image: "attachment-1" })).isError).toBeUndefined();
    expect((await call(tools, { image: "attachment-2" })).isError).toBe(true);
  });

  it("is offered only to a model that cannot read images while Sees images can take one", () => {
    const describer = (available: boolean) => ({
      available: () =>
        available
          ? { kind: "available" as const, describedBy: described.describedBy }
          : { kind: "refused" as const, reason: "Luna can't read images." },
      describe: vi.fn(async () => described),
    });
    const offered = (readsImages: boolean, available: boolean) =>
      lookToolForThread({
        describer: describer(available),
        threadId: "thread-1",
        threadType: "thread.checkout",
        threadModel: "Luna",
        readsImages,
        uuid: () => "id",
      })?.definitions.map((definition) => definition.name);
    expect(offered(false, true)).toEqual([LOOK_TOOL_NAME]);
    expect(offered(true, true)).toBeUndefined();
    expect(offered(false, false)).toBeUndefined();
  });

  it("refuses an image file on the host protected-files list without describing it", async () => {
    const folder = await folderWithImage();
    const canonicalFolder = await realpath(folder);
    const protectedImage = join(canonicalFolder, "shots", "login.png");
    const previous = currentProtectedFilesChoice();
    applyProtectedFilesChoice({ ...previous, added: [...previous.added, protectedImage] });
    try {
      const describe = vi.fn(async () => described);
      const tools = createLookTool({ describe, folder });
      const outcome = await call(tools, { image: "shots/login.png", question: "Any errors?" });
      expect(outcome.isError).toBe(true);
      expect(describe).not.toHaveBeenCalled();
    } finally {
      applyProtectedFilesChoice(previous);
    }
  });

  it("allows a Full-access thread to describe an image added to Protected files while still refusing provider sign-ins and thread secrets", async () => {
    const folder = await folderWithImage();
    const canonicalFolder = await realpath(folder);
    const dataDirectory = join(canonicalFolder, "data");
    const runtimeDirectory = join(canonicalFolder, "runtime");
    const protectedImage = join(canonicalFolder, "shots", "login.png");
    const providerSignIn = join(dataDirectory, "providers", "codex", "acct", "sign-in.png");
    const threadSecret = join(runtimeDirectory, "thread-secrets", "host", "thread", "secret.png");
    await mkdir(join(dataDirectory, "providers", "codex", "acct"), { recursive: true });
    await mkdir(join(runtimeDirectory, "thread-secrets", "host", "thread"), { recursive: true });
    await writeFile(providerSignIn, new Uint8Array([137, 80, 78, 71]));
    await writeFile(threadSecret, new Uint8Array([137, 80, 78, 71]));

    const previous = secretGuardConfiguration();
    configureSecretGuardLocations({ dataDirectory, runtimeDirectory });
    applyProtectedFilesChoice({
      ...previous.choice,
      added: [...previous.choice.added, protectedImage],
    });
    try {
      const fullAccessThreadId = "10000000-0000-4000-8000-000000000001";
      const describe = vi.fn(async () => described);
      let fullAccess = true;
      const tools = lookToolForThread({
        describer: {
          available: () => ({ kind: "available", describedBy: described.describedBy }),
          describe,
        },
        threadId: fullAccessThreadId,
        threadType: "thread.checkout",
        threadModel: "Luna",
        readsImages: false,
        folder,
        fullAccess: () => fullAccess,
        uuid: () => "id",
      });
      expect(tools).toBeDefined();
      if (tools === undefined) return;

      // Full access without Strict allows a user-added Protected-files image inside the folder.
      const allowed = await call(tools, { image: "shots/login.png", question: "Any errors?" });
      expect(allowed.isError).toBeUndefined();
      expect(describe).toHaveBeenCalledOnce();

      // Provider sign-ins and thread secrets stay refused even at Full access.
      const signInOutcome = await call(tools, {
        image: "data/providers/codex/acct/sign-in.png",
      });
      expect(signInOutcome.isError).toBe(true);
      const threadSecretOutcome = await call(tools, {
        image: "runtime/thread-secrets/host/thread/secret.png",
      });
      expect(threadSecretOutcome.isError).toBe(true);
      expect(describe).toHaveBeenCalledOnce();

      // An active sandbox/Strict policy keeps refusing user-added protected files even at Full access.
      const selection = decodeSandboxPolicySelection({
        policy: {
          schemaVersion: 1,
          revision: 1,
          filesystem: { readOnlyRoots: [], readWriteRoots: [canonicalFolder], protectedPaths: [] },
          network: "existing-policy",
          credentials: "isolated",
          hostServices: "blocked",
        },
        context: {
          root: canonicalFolder,
          hostId: "local",
          projectId: "20000000-0000-4000-8000-000000000001",
          threadId: fullAccessThreadId,
          checkoutId: "30000000-0000-4000-8000-000000000001",
          sessionId: "sandbox-session",
          provider: "harness",
        },
      });
      configureSandboxRestrictionsAuthority({
        validateSelection: () => true,
        active: (id) => (id === fullAccessThreadId ? selection : undefined),
        beginTurn: () => ({ status: "refused", message: "unused" }),
        storageDirectory: () => undefined,
        deny: () => undefined,
        registerCleanup: () => () => undefined,
      });
      const strictOutcome = await call(tools, { image: "shots/login.png" });
      expect(strictOutcome.isError).toBe(true);
      expect(describe).toHaveBeenCalledOnce();

      // Below Full access (with no sandbox authority), user-added protected files are refused.
      configureSandboxRestrictionsAuthority(undefined);
      fullAccess = false;
      const guardedOutcome = await call(tools, { image: "shots/login.png" });
      expect(guardedOutcome.isError).toBe(true);
      expect(describe).toHaveBeenCalledOnce();
    } finally {
      configureSandboxRestrictionsAuthority(undefined);
      applyProtectedFilesChoice(previous.choice);
      if (previous.dataDirectory !== undefined) {
        configureSecretGuardLocations({
          dataDirectory: previous.dataDirectory,
          runtimeDirectory: previous.runtimeDirectory,
        });
      }
      await rm(folder, { recursive: true, force: true });
    }
  });
});
