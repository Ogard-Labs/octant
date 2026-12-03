import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import type {
  PlatformHtmlPreviewOutcome,
  PlatformHtmlVisualHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-api/platform-tools";
import {
  HTML_VISUAL_TOOL_DEFINITION,
  HTML_VISUAL_TOOL_NAME,
  builtinHtmlVisualToolPlugin,
  composeBuiltinPlatformToolSet,
  detectHtmlInlineLayoutIssues,
} from "@octant/plugin-host/platform-tools";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

export { HTML_VISUAL_TOOL_DEFINITION, HTML_VISUAL_TOOL_NAME, detectHtmlInlineLayoutIssues };
export type HtmlPreviewOutcome = PlatformHtmlPreviewOutcome;

const MAX_HTML_BYTES = 128 * 1024;

export interface HtmlVisualToolDeps {
  readonly workspaceRoot?: string;
  readonly previewHtml: (input: {
    readonly html: string;
    readonly width: number;
    readonly appearance: "dark" | "light";
    readonly signal?: AbortSignal;
  }) => Promise<HtmlPreviewOutcome | { readonly status: "unavailable"; readonly message: string }>;
  readonly renderInlineHtml: (input: {
    readonly title: string;
    readonly html: string;
    readonly height: number;
    readonly signal?: AbortSignal;
  }) => Promise<
    | { readonly status: "rendered"; readonly canvasId: string; readonly versionId?: string }
    | { readonly status: "refused"; readonly message: string }
  >;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

/**
 * Host-side capability adapter for `PlatformHtmlVisualHostPort`. Enforces
 * workspace-folder confinement when reading `.html` files on disk.
 */
export function createHtmlVisualHostPort(deps: HtmlVisualToolDeps): PlatformHtmlVisualHostPort {
  return {
    readSource: async ({ html: inlineHtml, path: rawPath }) => {
      if (inlineHtml !== undefined) {
        if (
          inlineHtml.trim().length === 0 ||
          Buffer.byteLength(inlineHtml, "utf8") > MAX_HTML_BYTES
        ) {
          return {
            ok: false,
            error: "invalid-input",
            message: `html must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes.`,
          };
        }
        return { ok: true, html: inlineHtml };
      }
      const filePath = rawPath?.trim();
      if (filePath === undefined || !filePath.toLowerCase().endsWith(".html")) {
        return {
          ok: false,
          error: "invalid-input",
          message: "path must point to an .html file.",
        };
      }
      if (deps.workspaceRoot === undefined) {
        return {
          ok: false,
          error: "invalid-input",
          message:
            "Reading an .html file path requires a workspace folder; pass inline html instead.",
        };
      }
      const root = path.resolve(deps.workspaceRoot);
      const resolved = path.isAbsolute(filePath)
        ? path.resolve(filePath)
        : path.resolve(root, filePath);
      if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
        return {
          ok: false,
          error: "invalid-input",
          message: "path must stay inside this thread's workspace folder.",
        };
      }
      try {
        const [canonicalRoot, canonicalFile] = await Promise.all([
          realpath(root),
          realpath(resolved),
        ]);
        if (
          canonicalFile !== canonicalRoot &&
          !canonicalFile.startsWith(`${canonicalRoot}${path.sep}`)
        ) {
          return {
            ok: false,
            error: "invalid-input",
            message: "path must stay inside this thread's workspace folder.",
          };
        }
        const content = await readFile(canonicalFile, "utf8");
        if (content.trim().length === 0 || Buffer.byteLength(content, "utf8") > MAX_HTML_BYTES) {
          return {
            ok: false,
            error: "invalid-input",
            message: `HTML file must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes.`,
          };
        }
        return { ok: true, html: content };
      } catch {
        return {
          ok: false,
          error: "invalid-input",
          message: `Could not read HTML file "${filePath}".`,
        };
      }
    },
    preview: (input, signal) =>
      deps.previewHtml({
        ...input,
        ...(signal === undefined ? {} : { signal }),
      }),
    render: (input, signal) =>
      deps.renderInlineHtml({
        ...input,
        ...(signal === undefined ? {} : { signal }),
      }),
  };
}

export function createHtmlVisualTools(deps: HtmlVisualToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const port: PlatformToolHostPort = {
    turn: {
      mode: "code",
      inPlan: () => false,
      fullAccess: () => true,
      allowed: () => true,
    },
    html: createHtmlVisualHostPort(deps),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinHtmlVisualToolPlugin],
    port,
    allowTool: (name) => isToolAllowedByAllowlist(allowlist, name),
  });
  return {
    definitions: set.definitions,
    execute: async ({ name, inputJson, signal }) => {
      const profile = decideProfileToolConstraint({
        toolId: HTML_VISUAL_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") {
        return {
          result: { error: "profile-tool-refused", message: profile.reason },
          isError: true,
        };
      }
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return {
        result: outcome.result,
        isError: outcome.isError === true,
        ...(outcome.images === undefined ? {} : { images: outcome.images }),
      };
    },
  };
}
