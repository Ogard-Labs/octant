import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { MAX_CODE_REPOSITORY_TEXT_BYTES } from "@octant/contracts";
import type {
  CheckoutThreadFailure,
  CodeFileSaveResultEnvelope,
  CodeSelectedRepository,
  ThreadRepositoryCommand,
  ThreadRepositoryResult,
} from "@octant/contracts";
import { secretGuardRefusal } from "../process/secretGuard";
import { CodeContentStore } from "./codeContentStore";
import { CodeFileService, type CodeFileOperationPort } from "./codeFileService";
import { hasGitMarker } from "./threadRepositoryIdentity";

type SaveRequest = Extract<
  ThreadRepositoryCommand,
  { kind: typeof THREAD_COMMAND.checkout.saveRepositoryFile }
>;
type OpenRequest = Extract<
  ThreadRepositoryCommand,
  { kind: typeof THREAD_COMMAND.checkout.openRepositoryFile }
>;

export type SaveSelectedFile = (
  command: SaveRequest,
  selected: CodeSelectedRepository,
  files: Pick<CodeFileService, "save">,
) => Promise<CodeFileSaveResultEnvelope>;

/** A nested checkout or metadata directory needs its own authority. */
function ordinaryFilePath(root: string, relativePath: string): boolean {
  const components = relativePath.split("/");
  if (components.some((part) => part.toLowerCase() === ".git")) return false;
  try {
    let directory = root;
    for (const part of components.slice(0, -1)) {
      directory = join(directory, part);
      if (!lstatSync(directory).isDirectory() || hasGitMarker(directory)) return false;
    }
    const path = join(root, relativePath);
    const file = lstatSync(path);
    return file.isFile() && file.nlink === 1 && secretGuardRefusal(path) === undefined;
  } catch {
    return false;
  }
}

export async function executeSelectedFile(input: {
  readonly command: OpenRequest | SaveRequest;
  readonly selected: CodeSelectedRepository;
  readonly port: CodeFileOperationPort;
  readonly current: () => boolean;
  readonly save: SaveSelectedFile;
  readonly failure: (category: CheckoutThreadFailure["category"], message: string) => Error;
}): Promise<ThreadRepositoryResult> {
  const { command, selected, port, failure } = input;
  const {
    threadId,
    checkoutId,
    expectedSelectionVersion: selectionVersion,
    relativePath,
  } = command;
  const rootPath = selected.canonicalRoot;
  const permitted = () => input.current() && ordinaryFilePath(rootPath, relativePath);
  if (!permitted()) throw failure("unauthorized", "The selected file is unavailable.");
  // No staged content id can escape into a Project-scoped reader.
  const content = new CodeContentStore();
  const files = new CodeFileService({
    content,
    port: {
      execute: async (request) => {
        if (request.operation !== "cancelSession" && !permitted())
          return { ok: false, failure: { code: "interrupted" } };
        // Cancelling the native transport would only abandon its reply. Let
        // the issued frame settle, then refuse the next step after removal.
        return port.execute(request);
      },
    },
  });
  const response = { threadId, checkoutId, selectionVersion, relativePath };
  const opened = await files.open({
    rootPath,
    rootIdentity: { device: selected.device, inode: selected.inode },
    path: relativePath,
    maximumBytes: MAX_CODE_REPOSITORY_TEXT_BYTES,
  });
  try {
    if (opened.status !== "editable" || opened.metadata.byteLength > MAX_CODE_REPOSITORY_TEXT_BYTES)
      throw failure("unavailable", "Choose an existing text file of at most 512 KiB.");
    if (!permitted()) throw failure("stale", "The file is no longer available.");
    if (command.kind === THREAD_COMMAND.checkout.saveRepositoryFile) {
      const { identity, digest } = opened.metadata;
      const sameFile =
        identity.device === command.expectedIdentity.device &&
        identity.inode === command.expectedIdentity.inode;
      if (!sameFile || digest !== command.expectedDigest)
        return {
          kind: "thread-repository-file-saved",
          ...response,
          result: {
            status: "conflict",
            failure: {
              category: "conflict",
              code: sameFile ? "digest-mismatch" : "identity-mismatch",
            },
          },
        };
      // The native helper compares the same expectation again when committing.
      const { result } = await input.save(command, selected, files);
      return { kind: "thread-repository-file-saved", ...response, result };
    }
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      content.get(opened.content.contentId),
    );
    return { kind: "thread-repository-file", ...response, text, metadata: opened.metadata };
  } finally {
    if (opened.status === "editable" || opened.status === "image")
      content.purge(opened.content.contentId);
  }
}
