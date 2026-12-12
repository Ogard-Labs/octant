/**
 * The styled prompt's code loads the first time a prompt mounts with Markdown
 * as you type on, so the first window carries none of it. Until it has loaded
 * the prompt edits as plain text.
 */
type ComposerMarkdownDom = typeof import("./composerMarkdownDom");

let loaded: ComposerMarkdownDom | undefined;
let loading: Promise<ComposerMarkdownDom> | undefined;

export function loadedComposerMarkdown(): ComposerMarkdownDom | undefined {
  return loaded;
}

export function loadComposerMarkdown(): Promise<ComposerMarkdownDom> {
  loading ??= import("./composerMarkdownDom").then((module) => {
    loaded = module;
    return module;
  });
  return loading;
}
