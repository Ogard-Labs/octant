import { basename } from "node:path";
import type {
  CodeCheckoutIdentity,
  CodeRelativePath,
  PreviewCodeFileRequest,
  PreviewTarget,
  WindowId,
} from "@octant/contracts";
import { readConfinedCodeFile } from "../checkout/codeConfinedFileRead";
import type { CodeTestSourcePort } from "../checkout/codeDirectoryPort";
import type { CodeFileMetadata } from "../checkout/codeFileService";
import type { CodeOperationService } from "../checkout/codeOperationService";
import type { CodeFileRootResolution } from "../checkout/checkoutThreadService";
import { joinCodePath, resolveContainedPath } from "../checkout/codePathConfinement";
import { FilePreviewRefs, type FilePreviewRefsOptions } from "./filePreviewRefs";

interface CheckoutFile extends Pick<CodeFileRootResolution, "publication"> {
  readonly checkout: CodeCheckoutIdentity;
  readonly current: () => boolean;
  readonly inspect: () => Promise<CodeFileMetadata | undefined>;
}

export interface CodeOfficeEdit extends CheckoutFile {
  readonly withCheckout: <T>(save: () => Promise<T>) => Promise<T | undefined>;
  readonly revalidate: () => Promise<boolean>;
}

type ResolveFile = (
  windowId: WindowId,
  choice: PreviewCodeFileRequest,
) => Promise<
  | {
      readonly port: CodeTestSourcePort;
      readonly folder: string;
      readonly relativePath: CodeRelativePath;
      readonly identity: string;
      readonly current: () => boolean;
      readonly codeEdit?: CheckoutFile;
    }
  | undefined
>;

/** Only the local window that chose this file can use the opaque reference.
 * Keep just its identity. Each delivery gets fresh bytes through Code's confined reader. */
export class CodeFilePreviews {
  readonly #resolve: ResolveFile;
  readonly #withOfficeSave: CodeOperationService["withOfficeSave"] | undefined;
  readonly #refs: FilePreviewRefs<{
    readonly windowId: WindowId;
    readonly choice: PreviewCodeFileRequest;
    readonly identity: string;
  }>;

  constructor(
    options: FilePreviewRefsOptions & {
      readonly resolve: ResolveFile;
      readonly withOfficeSave?: CodeOperationService["withOfficeSave"] | undefined;
    },
  ) {
    this.#refs = new FilePreviewRefs(options);
    this.#resolve = options.resolve;
    this.#withOfficeSave = options.withOfficeSave;
  }

  async mint(
    windowId: WindowId,
    choice: PreviewCodeFileRequest,
  ): Promise<PreviewTarget | undefined> {
    if (!/\.(docx|xlsx|pptx|pdf)$/i.test(choice.relativePath)) return undefined;
    const placed = await this.#resolve(windowId, choice);
    if (placed === undefined) return undefined;
    const file = await resolveContainedPath(
      placed.port,
      placed.folder,
      joinCodePath(placed.folder, placed.relativePath),
    );
    if (!file?.stat.isFile || !placed.current()) return undefined;
    return {
      ...this.#refs.remember(choice.projectId, { windowId, choice, identity: placed.identity }),
      hostId: this.#refs.hostId,
      projectId: choice.projectId,
      kind: "file",
      displayName: basename(placed.relativePath),
      checkoutThreadId: choice.threadId,
    };
  }

  async resolveFile(windowId: WindowId | undefined, target: PreviewTarget, maximumBytes: number) {
    const record = this.#refs.lookup(target);
    if (
      windowId === undefined ||
      record?.windowId !== windowId ||
      target.kind !== "file" ||
      target.checkoutThreadId !== record.choice.threadId ||
      target.displayName !== basename(record.choice.relativePath)
    )
      return undefined;
    const placed = await this.#resolve(windowId, record.choice);
    if (placed === undefined || placed.identity !== record.identity || !placed.current())
      return undefined;
    const result = await readConfinedCodeFile({
      port: placed.port,
      canonicalRoot: placed.folder,
      relativePath: placed.relativePath,
      maximumBytes,
    });
    if (!placed.current()) return undefined;
    const source = {
      folder: placed.folder,
      relativePath: placed.relativePath,
      displayName: target.displayName,
      current: () => this.#refs.lookup(target) === record && placed.current(),
    };
    if (result.status === "read") {
      const edit = placed.codeEdit;
      const withOfficeSave = this.#withOfficeSave;
      const confinedRead = Buffer.from(result.bytes);
      if (
        !edit ||
        !withOfficeSave ||
        (edit.checkout.kind !== "plain-folder" && !edit.publication) ||
        (edit.checkout.kind === "managed-worktree" && !edit.publication?.withReceipt) ||
        edit.checkout.id !== record.choice.checkoutId ||
        record.choice.relativePath.startsWith("/") ||
        placed.relativePath !== record.choice.relativePath
      )
        return { ...source, confinedRead };
      // Directory identity and the journal can stay unchanged while Git
      // switches branches or a managed worktree enters cleanup.
      const resolveEdit = async () => {
        const live = await this.#resolve(windowId, record.choice);
        if (
          !live?.codeEdit ||
          live.identity !== record.identity ||
          live.folder !== placed.folder ||
          live.relativePath !== placed.relativePath ||
          live.codeEdit.checkout.id !== edit.checkout.id ||
          !live.current() ||
          !live.codeEdit.current() ||
          !source.current() ||
          !edit.current()
        )
          return undefined;
        return live.codeEdit;
      };
      return {
        ...source,
        confinedRead,
        codeEdit: {
          ...edit,
          withCheckout: <T>(save: () => Promise<T>) => withOfficeSave(placed.folder, save),
          inspect: async () => (await resolveEdit())?.inspect(),
          revalidate: async () => (await resolveEdit()) !== undefined,
        },
      };
    }
    if (result.reason !== "too-large") return undefined;
    // The confined reader refuses oversized files without reading any bytes.
    // Measure the same choice again for the limit notice, never an unbounded read.
    const file = await resolveContainedPath(
      placed.port,
      placed.folder,
      joinCodePath(placed.folder, placed.relativePath),
    );
    if (!file?.stat.isFile || file.stat.size <= maximumBytes || !placed.current()) return undefined;
    return { ...source, confinedRead: { oversized: file.stat.size } };
  }
}
