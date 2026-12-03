import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ProviderToolDefinition, ProviderToolImage } from "@octant/contracts";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import { withToolFamilyHelp, type AppManagedToolSet } from "../providers/appManagedToolSet";

export const HTML_VISUAL_TOOL_NAME = "octant_html";

const MAX_HTML_BYTES = 128 * 1024;
const MIN_WIDTH = 240;
const MAX_WIDTH = 1_600;
const DEFAULT_WIDTH = 728;
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 2_000;

export const HTML_VISUAL_TOOL_DEFINITION: ProviderToolDefinition = {
  name: HTML_VISUAL_TOOL_NAME,
  description:
    "Preview and render self-contained HTML visuals (charts, diagrams, interactive mockups) inline in this thread. Call preview first to verify layout (returns PNG image, measured contentHeight, and console output; Plan-safe), then render to display it inline above your final reply.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["help", "preview", "render"] },
      title: { type: "string", maxLength: 160 },
      html: { type: "string", maxLength: MAX_HTML_BYTES },
      path: { type: "string", maxLength: 1_024 },
      width: { type: "integer", minimum: MIN_WIDTH, maximum: MAX_WIDTH },
      height: { type: "integer", minimum: MIN_HEIGHT, maximum: MAX_HEIGHT },
      appearance: { type: "string", enum: ["dark", "light"] },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

const HELP = [
  "preview { html or path, width? (240-1600, default 728), appearance? (dark|light, default dark) }: renders a self-contained HTML document in Octant's sandboxed previewer and returns a PNG screenshot, measured contentHeight, and console output (Plan-safe).",
  "render { title, height (80-2000), html or path }: displays the finished HTML visual inline in this thread above your final reply via Octant's inline Canvas design frame. Avoid vh units or height:100% on html/body; use fluid widths and theme CSS variables.",
].join("\n");

export interface HtmlPreviewOutcome {
  readonly status: "previewed";
  readonly contentHeight: number;
  readonly width: number;
  readonly appearance: "dark" | "light";
  readonly image?: ProviderToolImage;
  readonly consoleOutput?: ReadonlyArray<string>;
  readonly warnings?: ReadonlyArray<string>;
}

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

function fail(error: string, message?: string) {
  return { result: { error, ...(message === undefined ? {} : { message }) }, isError: true };
}

/**
 * Checks for common viewport-unit layout traps (`100vh` / `height: 100%` on
 * `html`/`body`) that cause resize loops in auto-sized inline frames.
 */
export function detectHtmlInlineLayoutIssues(html: string): ReadonlyArray<string> {
  const issues: string[] = [];
  if (/(?:^|[>{\s;,])(?:html|body)[^{]*\{[^}]*height\s*:\s*100%/is.test(html)) {
    issues.push("Avoid height: 100% on html or body; let content determine frame height.");
  }
  if (/\d+(?:\.\d+)?\s*(?:d|s|l)?vh\b/i.test(html)) {
    issues.push(
      "Avoid vh units in inline HTML frames; use explicit pixel heights for charts/boxes.",
    );
  }
  return issues;
}

export function createHtmlVisualTools(deps: HtmlVisualToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const resolveHtmlSource = async (
    fields: Record<string, unknown>,
  ): Promise<
    { readonly ok: true; readonly html: string } | { readonly ok: false; readonly message: string }
  > => {
    const inlineHtml = typeof fields.html === "string" ? fields.html : undefined;
    const filePath = typeof fields.path === "string" ? fields.path.trim() : undefined;
    if (
      (inlineHtml === undefined && filePath === undefined) ||
      (inlineHtml !== undefined && filePath !== undefined)
    ) {
      return {
        ok: false,
        message: "Provide exactly one of html (inline string) or path (.html file path).",
      };
    }
    if (inlineHtml !== undefined) {
      if (
        inlineHtml.trim().length === 0 ||
        Buffer.byteLength(inlineHtml, "utf8") > MAX_HTML_BYTES
      ) {
        return { ok: false, message: `html must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes.` };
      }
      return { ok: true, html: inlineHtml };
    }
    if (filePath === undefined || !filePath.toLowerCase().endsWith(".html")) {
      return { ok: false, message: "path must point to an .html file." };
    }
    if (deps.workspaceRoot === undefined) {
      return {
        ok: false,
        message:
          "Reading an .html file path requires a workspace folder; pass inline html instead.",
      };
    }
    const root = path.resolve(deps.workspaceRoot);
    const resolved = path.isAbsolute(filePath)
      ? path.resolve(filePath)
      : path.resolve(root, filePath);
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
      return { ok: false, message: "path must stay inside this thread's workspace folder." };
    }
    try {
      const content = await readFile(resolved, "utf8");
      if (content.trim().length === 0 || Buffer.byteLength(content, "utf8") > MAX_HTML_BYTES) {
        return { ok: false, message: `HTML file must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes.` };
      }
      return { ok: true, html: content };
    } catch {
      return { ok: false, message: `Could not read HTML file "${filePath}".` };
    }
  };

  const tools: AppManagedToolSet = {
    definitions: isToolAllowedByAllowlist(allowlist, HTML_VISUAL_TOOL_NAME)
      ? [HTML_VISUAL_TOOL_DEFINITION]
      : [],
    execute: async ({ name, inputJson, signal }) => {
      if (signal?.aborted) return fail("tool-interrupted");
      if (name !== HTML_VISUAL_TOOL_NAME) return fail("tool-unavailable");
      const profile = decideProfileToolConstraint({
        toolId: HTML_VISUAL_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") return fail("profile-tool-refused", profile.reason);

      let parsed: unknown;
      try {
        parsed = JSON.parse(inputJson);
      } catch {
        return fail("invalid-input", "Tool input must be a JSON object.");
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return fail("invalid-input", "Tool input must be a JSON object.");
      }
      const fields = parsed as Record<string, unknown>;

      if (fields.operation === "preview") {
        const source = await resolveHtmlSource(fields);
        if (!source.ok) return fail("invalid-input", source.message);
        const width =
          fields.width === undefined
            ? DEFAULT_WIDTH
            : typeof fields.width === "number" &&
                Number.isInteger(fields.width) &&
                fields.width >= MIN_WIDTH &&
                fields.width <= MAX_WIDTH
              ? fields.width
              : undefined;
        if (width === undefined) {
          return fail(
            "invalid-input",
            `width must be an integer between ${MIN_WIDTH} and ${MAX_WIDTH}.`,
          );
        }
        const appearance =
          fields.appearance === undefined
            ? "dark"
            : fields.appearance === "dark" || fields.appearance === "light"
              ? fields.appearance
              : undefined;
        if (appearance === undefined) {
          return fail("invalid-input", 'appearance must be "dark" or "light".');
        }
        const layoutWarnings = detectHtmlInlineLayoutIssues(source.html);
        const outcome = await deps.previewHtml({
          html: source.html,
          width,
          appearance,
          ...(signal === undefined ? {} : { signal }),
        });
        if (outcome.status !== "previewed") {
          return fail("preview-unavailable", outcome.message);
        }
        const allWarnings = [...layoutWarnings, ...(outcome.warnings ?? [])];
        return {
          result: {
            status: "previewed",
            width: outcome.width,
            contentHeight: outcome.contentHeight,
            appearance: outcome.appearance,
            ...(outcome.consoleOutput !== undefined && outcome.consoleOutput.length > 0
              ? { consoleOutput: outcome.consoleOutput }
              : {}),
            ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
          },
          ...(outcome.image === undefined ? {} : { images: [outcome.image] }),
          isError: false,
        };
      }

      if (fields.operation === "render") {
        const source = await resolveHtmlSource(fields);
        if (!source.ok) return fail("invalid-input", source.message);
        if (typeof fields.title !== "string" || fields.title.trim().length === 0) {
          return fail("invalid-input", "render requires a non-empty title.");
        }
        const height =
          typeof fields.height === "number" &&
          Number.isInteger(fields.height) &&
          fields.height >= MIN_HEIGHT &&
          fields.height <= MAX_HEIGHT
            ? fields.height
            : undefined;
        if (height === undefined) {
          return fail(
            "invalid-input",
            `render requires integer height between ${MIN_HEIGHT} and ${MAX_HEIGHT}.`,
          );
        }
        const layoutIssues = detectHtmlInlineLayoutIssues(source.html);
        if (layoutIssues.length > 0) {
          return fail("invalid-html-layout", layoutIssues.join(" "));
        }
        const rendered = await deps.renderInlineHtml({
          title: fields.title.trim(),
          html: source.html,
          height,
          ...(signal === undefined ? {} : { signal }),
        });
        if (rendered.status !== "rendered") {
          return fail("render-refused", rendered.message);
        }
        return {
          result: {
            status: "rendered",
            canvasId: rendered.canvasId,
            ...(rendered.versionId === undefined ? {} : { versionId: rendered.versionId }),
            height,
            note: "Shown inline above your final reply; do not announce or restate its contents.",
          },
          isError: false,
        };
      }

      return fail("invalid-input", 'operation must be "preview", "render", or "help".');
    },
  };
  return withToolFamilyHelp(tools, { [HTML_VISUAL_TOOL_NAME]: HELP });
}
