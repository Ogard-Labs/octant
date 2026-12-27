import type { IBufferCell, Terminal } from "@xterm/xterm";
import { terminalMaskColumns, type TerminalDisplayMask } from "./terminalDisplayMask";

// xterm 6 has no public pre-paint hook. Keep the dependency on its DOM
// renderer here. onRender fires too late, and WebGL reads the raw buffer
// directly. Only the row factory receives copies, never the parser or addons.
interface RenderLine {
  readonly clone: () => RenderLine;
  readonly setCellFromCodepoint: (
    column: number,
    codePoint: number,
    width: number,
    attributes: IBufferCell,
  ) => void;
}

interface DomRenderer {
  readonly _rowFactory: {
    createRow: (line: RenderLine, row: number, ...args: unknown[]) => HTMLSpanElement[];
  };
  readonly clear: () => void;
  renderRows: (start: number, end: number) => void;
}

interface RendererCore {
  readonly _renderService?: { readonly _renderer?: { readonly value?: DomRenderer } };
  _createRenderer: () => DomRenderer;
}

export interface MaskedTerminalView {
  readonly update: (scope: TerminalDisplayMask) => void;
  readonly restore: () => void;
}

function protectRows(
  terminal: Terminal,
  renderer: DomRenderer,
  initial: TerminalDisplayMask,
  keyBlockOpen: () => boolean,
): MaskedTerminalView | undefined {
  const factory = renderer._rowFactory;
  if (
    typeof factory?.createRow !== "function" ||
    typeof renderer.renderRows !== "function" ||
    typeof renderer.clear !== "function"
  ) {
    return undefined;
  }
  const createRow = factory.createRow;
  const renderRows = renderer.renderRows;
  let scope = initial;
  const project = () =>
    keyBlockOpen()
      ? new Map<number, readonly number[]>()
      : terminalMaskColumns(terminal.buffer.active, terminal.rows, scope);
  let frame: ReturnType<typeof project> | undefined;
  const withheld = () => {
    const mark = document.createElement("span");
    mark.textContent = "••••";
    return [mark];
  };
  factory.createRow = (source, row, ...args) => {
    try {
      // Link hover calls the factory directly, outside renderRows.
      const columns = (frame ?? project()).get(row);
      if (!columns) return withheld();
      if (columns.length === 0) return createRow.call(factory, source, row, ...args);
      const copy = source.clone();
      if (copy === source) return withheld();
      const buffer = terminal.buffer.active;
      const line = buffer.getLine(row);
      const scratch = buffer.getNullCell();
      for (const column of columns) {
        const cell = line?.getCell(column, scratch);
        if (!cell) return withheld();
        copy.setCellFromCodepoint(column, 0x2022, 1, cell);
      }
      return createRow.call(factory, copy, row, ...args);
    } catch {
      return withheld();
    }
  };
  // A cursor edit can change a match on a different row. Reclassify and
  // repaint the entire viewport together, including previously drawn wraps.
  const paint = () => {
    try {
      frame = project();
      renderRows.call(renderer, 0, terminal.rows - 1);
    } catch {
      renderer.clear();
    } finally {
      frame = undefined;
    }
  };
  renderer.renderRows = paint;
  return {
    update: (next) => {
      scope = next;
      renderer.clear();
      // xterm keeps recently measured glyphs in hidden spans. A new
      // identity list may now cover one that was previously public.
      const samples = terminal.element?.querySelectorAll(
        ".xterm-width-cache-measure-container span",
      );
      for (const sample of samples ?? []) sample.textContent = "";
      paint();
    },
    restore: () => {
      renderer.renderRows = renderRows;
      factory.createRow = createRow;
      terminal.refresh(0, terminal.rows - 1);
    },
  };
}

/** Keep the same xterm session, scroll position, keyboard and selection. */
export function maskTerminalView(
  terminal: Terminal,
  element: HTMLElement,
  scope: TerminalDisplayMask,
  releaseGpu: () => void,
  keyBlockOpen: () => boolean,
): MaskedTerminalView {
  let view: MaskedTerminalView | undefined;
  const withhold = () => {
    // An incompatible renderer must never paint into the live document.
    const restore = view?.restore;
    const children = Array.from(element.childNodes);
    element.replaceChildren("••••");
    return {
      update: () => {},
      restore: () => {
        element.replaceChildren(...children);
        restore?.();
      },
    };
  };
  const core = (terminal as Terminal & { readonly _core?: RendererCore })._core;
  try {
    if (typeof core?._createRenderer !== "function") {
      view = withhold();
      releaseGpu();
      return view;
    }
    // Disposing WebGL creates a DOM renderer and resizes it synchronously.
    // Protect that very first paint before the addon gets the renderer back.
    const createRenderer = core._createRenderer;
    core._createRenderer = () => {
      const renderer = createRenderer.call(core);
      view = protectRows(terminal, renderer, scope, keyBlockOpen) ?? withhold();
      return renderer;
    };
    try {
      releaseGpu();
    } finally {
      core._createRenderer = createRenderer;
    }
    const renderer = core._renderService?._renderer?.value;
    if (!view && renderer) view = protectRows(terminal, renderer, scope, keyBlockOpen);
    if (!view || element.querySelector(".xterm-screen artifact")) return withhold();
    view.update(scope);
    return view;
  } catch {
    return withhold();
  }
}
