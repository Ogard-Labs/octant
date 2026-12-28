import { randomUUID } from "node:crypto";
import {
  chmod,
  link,
  lstat,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeImageGenerationScopeId,
  decodeWindowId,
  REPO_LESSON_PATH,
  type ServiceOffer,
} from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRemoteDevicePrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createServiceOfferRouteHandler } from "../offers/serviceOfferRoutes";
import type { ServiceOfferAnswer } from "../offers/serviceOfferDecision";
import { ServiceOfferService } from "../offers/serviceOfferService";
import * as repoLessonFiles from "./repoLessonFile";
import {
  RepoLessonService,
  type RepoLessonAdmission,
  type RepoLessonRoot,
  type RepoLessonScope,
} from "./repoLessonService";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000001");
const scopeId = decodeImageGenerationScopeId("00000000-0000-4000-8000-000000000002");
const scope = { threadKind: "thread.checkout", scopeId } as const;
const rule = "Keep adapters free of transport dependencies.";
const answer = JSON.stringify({ rule, section: "Conventions" });

describe.skipIf(process.platform !== "darwin" && process.platform !== "linux")(
  "reviewed repository lessons",
  () => {
    let folder: string;
    let root: RepoLessonRoot;
    let modelText: string | undefined;
    let offers: ServiceOfferService<ServiceOffer, ServiceOfferAnswer>;
    let service: RepoLessonService;
    const admission = { windowId, local: true, current: () => true };
    const complete = vi.fn(async () => modelText);

    beforeEach(async () => {
      folder = await realpath(await mkdtemp(join(tmpdir(), "octant-lesson-")));
      const info = await lstat(folder, { bigint: true });
      root = {
        path: folder,
        identity: { device: String(info.dev), inode: String(info.ino) },
        binding: "checkout",
        projectId: "project",
        branch: "lesson-worktree",
        plan: false,
        reading: () => "Codex reads AGENTS.md in Code.",
        current: () => true,
      };
      modelText = answer;
      complete.mockClear();
      offers = new ServiceOfferService(10, { uuid: randomUUID, now: Date.now });
      service = new RepoLessonService({ offers, root: async () => root, complete });
    });

    afterEach(async () => {
      offers.close();
      await rm(folder, { recursive: true, force: true });
    });

    const propose = () =>
      service.propose(admission, scope, "Transport leaked.", "Keep it separate.");

    async function proposal() {
      expect(await propose()).toEqual({ kind: "lesson-proposed" });
      const offer = offers.list(windowId, scope)[0];
      if (offer?.kind !== "repo-lesson") throw new Error("Missing lesson offer.");
      return offer;
    }

    async function preview(offerId: string, ruleText = rule) {
      const preview = await service.preview(admission, offerId, ruleText);
      if (preview.kind !== "lesson-preview") throw new Error(JSON.stringify(preview));
      return preview;
    }

    it("suggests a single rule from the correction, source excerpt and headings, then applies the exact reviewed edit", async () => {
      const path = join(folder, "AGENTS.md");
      const original =
        "\uFEFF# Rules\r\n\r\n## Conventions\r\n- Use adapters.\r\n\r\n## Later\r\nUnchanged.";
      await writeFile(path, original);
      await chmod(path, 0o640);
      const offer = await proposal();
      expect(offer).toMatchObject({ rule, section: "Conventions", branch: "lesson-worktree" });
      expect(complete).toHaveBeenCalledWith(
        root,
        scope,
        expect.objectContaining({
          correction: "Keep it separate.",
          excerpt: "Transport leaked.",
          headings: ["Conventions", "Later"],
        }),
        undefined,
      );
      expect(await readFile(path, "utf8")).toBe(original);
      const edited = "Use transport-neutral adapters.";
      const change = await preview(offer.offerId, edited);
      expect(change.diff).toContain(`+- ${edited}`);
      expect(await service.apply(admission, offer.offerId, change.previewId)).toEqual({
        kind: "lesson-applied",
      });
      expect(await readFile(path, "utf8")).toBe(
        original.replace("- Use adapters.\r\n", `- Use adapters.\r\n- ${edited}\r\n`),
      );
      expect((await lstat(path)).mode & 0o777).toBe(0o640);
      expect(offers.list(windowId, scope)).toEqual([]);
    });

    it("leaves an editable fallback after malformed output and exclusively creates a root instructions file", async () => {
      modelText = "not JSON";
      const offer = await proposal();
      expect(offer).toMatchObject({ path: "AGENTS.md", section: "Lessons" });
      expect(offer.rule).toBeUndefined();
      const change = await preview(offer.offerId);
      expect(change.diff).toContain("+# Agent instructions");
      await expect(readFile(join(folder, "AGENTS.md"))).rejects.toMatchObject({ code: "ENOENT" });
      expect(await service.apply(admission, offer.offerId, change.previewId)).toEqual({
        kind: "lesson-applied",
      });
      expect(await readFile(join(folder, "AGENTS.md"), "utf8")).toBe(
        `# Agent instructions\n\n## Lessons\n- ${rule}\n`,
      );
    });

    it("retains the proposal when the same inode changed and applies only after a fresh preview", async () => {
      const path = join(folder, "AGENTS.md");
      await writeFile(path, "## Conventions\n- First\n");
      const offer = await proposal();
      const change = await preview(offer.offerId);
      await writeFile(path, "## Conventions\n- Other\n");
      expect(await service.apply(admission, offer.offerId, change.previewId)).toEqual({
        kind: "lesson-refused",
        reason: "AGENTS.md changed; review again.",
      });
      expect(await readFile(path, "utf8")).toContain("- Other");
      expect(offers.find(windowId, offer.offerId)).toEqual(offer);
      const refreshed = await preview(offer.offerId);
      expect(await service.apply(admission, offer.offerId, refreshed.previewId)).toEqual({
        kind: "lesson-applied",
      });
    });

    it.skipIf(process.getuid?.() === 0)(
      "refuses to replace a read-only instruction file",
      async () => {
        const path = join(folder, "AGENTS.md");
        const original = "## Conventions\n- Existing rule\n";
        await writeFile(path, original, { mode: 0o444 });
        const offer = await proposal();
        const change = await preview(offer.offerId);

        expect(await service.apply(admission, offer.offerId, change.previewId)).toEqual({
          kind: "lesson-refused",
          reason: "Could not safely write AGENTS.md.",
        });
        expect(await readFile(path, "utf8")).toBe(original);
        expect(offers.find(windowId, offer.offerId)).toEqual(offer);
      },
    );

    it("keeps a finding's checkout selected through preview and apply", async () => {
      const linkedCheckout = "linked-checkout";
      const resolveRoot = vi.fn(
        async (_window: RepoLessonAdmission, _scope: RepoLessonScope, checkout?: string) =>
          checkout === linkedCheckout ? { ...root, checkoutId: checkout } : undefined,
      );
      service = new RepoLessonService({ offers, root: resolveRoot, complete });
      expect(
        await service.propose(admission, scope, "Finding", "Correction", linkedCheckout),
      ).toEqual({ kind: "lesson-proposed" });
      const offer = offers.list(windowId, scope)[0];
      if (offer?.kind !== "repo-lesson") throw new Error("Missing lesson offer.");
      const change = await preview(offer.offerId);
      expect(await service.apply(admission, offer.offerId, change.previewId)).toEqual({
        kind: "lesson-applied",
      });
      expect(resolveRoot.mock.calls.map(([, , checkout]) => checkout)).toEqual([
        linkedCheckout,
        linkedCheckout,
        linkedCheckout,
      ]);
    });

    it("holds the same proposal while its reviewed edit is being applied", async () => {
      const offer = await proposal();
      const change = await preview(offer.offerId);
      const started = Promise.withResolvers<void>();
      const proceed = Promise.withResolvers<void>();
      const write = repoLessonFiles.writeRepoLessonFile;
      const intercepted = vi
        .spyOn(repoLessonFiles, "writeRepoLessonFile")
        .mockImplementationOnce(async (...args) => {
          started.resolve();
          await proceed.promise;
          return await write(...args);
        });
      const applying = service.apply(admission, offer.offerId, change.previewId);
      try {
        await started.promise;
        const refusal = {
          kind: "lesson-refused",
          reason: "This repository lesson is being applied.",
        };
        expect(await service.preview(admission, offer.offerId, "A changed rule.")).toEqual(refusal);
        expect(await service.dismiss(admission, offer.offerId)).toEqual(refusal);
      } finally {
        proceed.resolve();
        intercepted.mockRestore();
        await applying;
      }
      expect(await applying).toEqual({ kind: "lesson-applied" });
    });

    it("offers CLAUDE.md when it is the only brief and refuses normalized duplicates", async () => {
      await writeFile(
        join(folder, "CLAUDE.md"),
        "## Conventions\n1. KEEP adapters free of  transport dependencies.\n",
      );
      const offer = await proposal();
      expect(offer.path).toBe("CLAUDE.md");
      expect(await service.preview(admission, offer.offerId, rule)).toEqual({
        kind: "lesson-refused",
        reason: "This rule is already in CLAUDE.md.",
      });
    });

    it("accepts Teach the repo in Work and Code through the local window route", async () => {
      const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
      const authority = new WindowAuthorityStore();
      authority.register({ windowId, capability, now: 0 });
      const declined = () => ({ outcome: { status: "cancelled" as const } });
      const route = createServiceOfferRouteHandler({
        offers,
        lessons: service,
        rules: {
          generate: declined,
          save: declined,
          transcribe: declined,
          narrate: declined,
          "video-generate": declined,
          "video-save": declined,
        },
        authorizeScope: async () => true,
        windowAuthorityStore: authority,
        now: () => 1,
        listImageProfiles: () => [],
      });
      const request = (body: object, authenticated = true) =>
        new Request(`http://127.0.0.1${REPO_LESSON_PATH}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(authenticated ? { "x-octant-window-capability": capability } : {}),
          },
          body: JSON.stringify(body),
        });
      const input = {
        kind: "teach",
        scopeId,
        excerpt: "An assistant reply.",
        correction: "Keep data local.",
      };
      expect((await route(request({ ...input, threadKind: "thread.folder" }, false)))?.status).toBe(
        401,
      );
      expect(
        (await route(request({ ...input, threadKind: "thread.folder", path: "../AGENTS.md" })))
          ?.status,
      ).toBe(400);
      expect(complete).not.toHaveBeenCalled();
      for (const threadKind of ["thread.folder", "thread.checkout"] as const) {
        const response = await route(request({ ...input, threadKind }));
        await expect(response?.json()).resolves.toEqual({ kind: "lesson-proposed" });
        expect(offers.list(windowId, { threadKind, scopeId })).toMatchObject([
          { kind: "repo-lesson" },
        ]);
      }
      const waiting = offers.list(windowId, scope)[0];
      if (waiting?.kind !== "repo-lesson") throw new Error("Missing Code proposal.");
      const previewed = await preview(waiting.offerId);
      const paired = request(
        { kind: "apply", offerId: waiting.offerId, previewId: previewed.previewId },
        false,
      );
      bindPrincipalRouteContext(paired, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: windowId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: scopeId as never,
          admittedBy: "host-person",
        }),
        scopeId: windowId,
      });
      await expect((await route(paired))?.json()).resolves.toMatchObject({
        kind: "lesson-refused",
        reason: expect.stringContaining("local window"),
      });
      await expect(readFile(join(folder, "AGENTS.md"))).rejects.toMatchObject({ code: "ENOENT" });
    });

    it("refuses links, Plan, paired devices, and concurrent attempts to apply one preview twice", async () => {
      const path = join(folder, "AGENTS.md");
      await symlink("/etc/hosts", path);
      expect(await propose()).toMatchObject({ kind: "lesson-refused" });
      await rm(path);
      const unrelated = join(folder, "other");
      await writeFile(unrelated, "# Other");
      await link(unrelated, path);
      expect(await propose()).toMatchObject({ kind: "lesson-refused" });
      await rm(path);
      const offer = await proposal();
      const change = await preview(offer.offerId);
      expect(
        await service.apply({ ...admission, local: false }, offer.offerId, change.previewId),
      ).toMatchObject({
        kind: "lesson-refused",
        reason: expect.stringContaining("local window"),
      });
      root = { ...root, plan: true };
      expect(await service.apply(admission, offer.offerId, change.previewId)).toMatchObject({
        kind: "lesson-refused",
        reason: expect.stringContaining("Plan"),
      });
      root = { ...root, plan: false };
      const results = await Promise.all([
        service.apply(admission, offer.offerId, change.previewId),
        service.apply(admission, offer.offerId, change.previewId),
      ]);
      expect(results.filter((result) => result.kind === "lesson-applied")).toHaveLength(1);
      expect(await readFile(path, "utf8")).toBe(`# Agent instructions\n\n## Lessons\n- ${rule}\n`);
    });
  },
);
