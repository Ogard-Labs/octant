import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  changeListeners: [] as Array<() => void>,
  changeDispose: vi.fn(),
  cursorListeners: [] as Array<
    (event: { position: { lineNumber: number; column: number } }) => void
  >,
  cursorDispose: vi.fn(),
  referenceDispose: vi.fn(),
  createModel: vi.fn(),
  editorDispose: vi.fn(),
  editorCreate: vi.fn(),
  diffCreate: vi.fn(),
  editorFocus: vi.fn(),
  editorUpdateOptions: vi.fn(),
  getModel: vi.fn(),
  installEnvironment: vi.fn(),
  model: undefined as unknown as {
    uri: { scheme: string; toString: () => string };
    getLanguageId: () => string;
    getOffsetAt: () => number;
    getPositionAt: (offset: number) => { lineNumber: number; column: number };
    isDisposed: () => boolean;
    dispose: () => void;
    getValue: () => string;
    onDidChangeContent: (listener: () => void) => { dispose: () => void };
    setValue: (value: string) => void;
  },
  modelDispose: vi.fn(),
  modelGetValue: vi.fn(),
  modelSetValue: vi.fn(),
  value: "stale",
  markers: new Map<string, ReadonlyArray<unknown>>(),
  setModelMarkers: vi.fn(),
  markerListeners: [] as Array<(uris: ReadonlyArray<{ toString(): string }>) => void>,
  definitionProviders: [] as Array<{
    provideDefinition: (
      model: unknown,
      position: { lineNumber: number; column: number },
      token: { isCancellationRequested: boolean },
    ) => Promise<ReadonlyArray<{ uri: { scheme: string; path: string }; range: unknown }> | null>;
  }>,
  openers: [] as Array<{
    openCodeEditor: (source: unknown, resource: unknown, selection?: unknown) => boolean;
  }>,
  editor: undefined as unknown,
  modeConfigurations: [] as Array<readonly [string, unknown]>,
  workerDefinitions: [] as ReadonlyArray<unknown>,
  decorationsSet: vi.fn(),
  registerTokensProviderFactory: vi.fn(),
  colorize: vi.fn(async () => "<span>coloured</span>"),
  defineTheme: vi.fn(),
  setTheme: vi.fn(),
  mouseDownListeners: [] as Array<
    (event: { target: { type: number; position?: { lineNumber: number } } }) => void
  >,
  actions: [] as Array<{
    id: string;
    keybindings?: ReadonlyArray<number>;
    run: (editor: { getPosition: () => { lineNumber: number } | null }) => void;
  }>,
}));

vi.mock("./monacoIntelligence", () => ({ installMonacoIntelligence: vi.fn() }));

const modelUri = {
  scheme: "octant-code",
  path: "/file",
  toString: () => "octant-code://checkout/file",
  with: () => modelUri,
};

mocks.model = {
  uri: modelUri,
  getLanguageId: () => "typescript",
  getOffsetAt: () => 7,
  getPositionAt: (offset: number) => ({ lineNumber: 1, column: offset + 1 }),
  isDisposed: () => false,
  dispose: mocks.modelDispose,
  getValue: mocks.modelGetValue,
  onDidChangeContent: (listener) => {
    mocks.changeListeners.push(listener);
    return { dispose: mocks.changeDispose };
  },
  setValue: mocks.modelSetValue,
};

vi.mock("monaco-editor", () => ({
  Uri: {
    parse: vi.fn(() => modelUri),
    from: (parts: { scheme: string; path: string }) => parts,
  },
  Range: class {
    constructor(
      readonly startLineNumber: number,
      readonly startColumn: number,
      readonly endLineNumber: number,
      readonly endColumn: number,
    ) {}
  },
  MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
  KeyCode: { F9: 67, F12: 70 },
  KeyMod: { CtrlCmd: 2048, Alt: 512 },
  editor: {
    MouseTargetType: { GUTTER_GLYPH_MARGIN: 2, CONTENT_TEXT: 6 },
    TrackedRangeStickiness: { NeverGrowsWhenTypingAtEdges: 1 },
    create: mocks.editorCreate.mockImplementation(() => {
      mocks.editor = {
        dispose: mocks.editorDispose,
        getPosition: () => ({ lineNumber: 2, column: 8 }),
        onDidChangeCursorPosition: (listener: (typeof mocks.cursorListeners)[number]) => {
          mocks.cursorListeners.push(listener);
          return { dispose: mocks.cursorDispose };
        },
        focus: mocks.editorFocus,
        updateOptions: mocks.editorUpdateOptions,
        createDecorationsCollection: () => ({ set: mocks.decorationsSet, clear: vi.fn() }),
        onMouseDown: (listener: (typeof mocks.mouseDownListeners)[number]) => {
          mocks.mouseDownListeners.push(listener);
          return { dispose: vi.fn() };
        },
        addAction: (action: (typeof mocks.actions)[number]) => {
          mocks.actions.push(action);
          return {
            dispose:
              action.id === "octant.language.checkout-references"
                ? mocks.referenceDispose
                : vi.fn(),
          };
        },
      };
      return mocks.editor;
    }),
    createDiffEditor: mocks.diffCreate.mockImplementation(() => {
      const side = { updateOptions: vi.fn() };
      return {
        dispose: vi.fn(),
        createViewModel: () => ({ dispose: vi.fn() }),
        setModel: vi.fn(),
        getOriginalEditor: () => side,
        getModifiedEditor: () => side,
        updateOptions: vi.fn(),
      };
    }),
    createModel: mocks.createModel,
    colorize: mocks.colorize,
    defineTheme: mocks.defineTheme,
    setTheme: mocks.setTheme,
    getModel: mocks.getModel,
    getModelMarkers: ({ owner }: { owner: string }) => mocks.markers.get(owner) ?? [],
    setModelMarkers: mocks.setModelMarkers.mockImplementation(
      (_model: unknown, owner: string, markers: ReadonlyArray<unknown>) =>
        mocks.markers.set(owner, markers),
    ),
    onDidChangeMarkers: (listener: (typeof mocks.markerListeners)[number]) => {
      mocks.markerListeners.push(listener);
      return { dispose: vi.fn() };
    },
    registerEditorOpener: (opener: (typeof mocks.openers)[number]) => {
      mocks.openers.push(opener);
      return { dispose: vi.fn() };
    },
  },
  typescript: {
    typescriptDefaults: {
      modeConfiguration: { definitions: true, hovers: true },
      setModeConfiguration: (modes: unknown) =>
        mocks.modeConfigurations.push(["typescript", modes]),
      setDiagnosticsOptions: () => undefined,
    },
    javascriptDefaults: {
      modeConfiguration: { definitions: true, hovers: true },
      setModeConfiguration: (modes: unknown) =>
        mocks.modeConfigurations.push(["javascript", modes]),
      setDiagnosticsOptions: () => undefined,
    },
    getTypeScriptWorker: async () => async () => ({
      getDefinitionAtPosition: async () => mocks.workerDefinitions,
    }),
    getJavaScriptWorker: async () => async () => ({
      getDefinitionAtPosition: async () => mocks.workerDefinitions,
    }),
  },
  languages: {
    getLanguages: () => [
      { id: "json", aliases: ["JSON"], extensions: [".json"] },
      { id: "typescript", aliases: ["TypeScript"], extensions: [".ts", ".tsx"] },
    ],
    registerTokensProviderFactory: mocks.registerTokensProviderFactory,
    registerDefinitionProvider: (
      _languages: unknown,
      provider: (typeof mocks.definitionProviders)[number],
    ) => {
      mocks.definitionProviders.push(provider);
      return { dispose: vi.fn() };
    },
  },
}));

vi.mock("./monacoEnvironment", () => ({
  installMonacoEnvironment: mocks.installEnvironment,
}));

import { DEFAULT_DARK_TOKENS, DEFAULT_LIGHT_TOKENS } from "@octant/theme/tokens";
import { SEARCH_HIT, resolveEditorColorProjection } from "@octant/theme/editor-colors";
import { colorizeCode, mount, mountDiff } from "./monacoRuntime";

describe("Monaco runtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.changeListeners.length = 0;
    mocks.mouseDownListeners.length = 0;
    mocks.actions.length = 0;
    mocks.cursorListeners.length = 0;
    mocks.value = "stale";
    mocks.modelGetValue.mockImplementation(() => mocks.value);
    mocks.modelSetValue.mockImplementation((value: string) => {
      mocks.value = value;
      for (const listener of mocks.changeListeners) listener();
    });
    mocks.getModel.mockReturnValue(mocks.model);
    mocks.createModel.mockReturnValue(mocks.model);
  });

  it("synchronizes an existing opaque model to the latest authoritative value", () => {
    const session = mount(document.createElement("div"), {
      language: "markdown",
      modelUri: "octant-code://checkout-opaque/file-opaque",
      onChange: vi.fn(),
      readOnly: false,
      value: "latest",
    });

    expect(mocks.modelSetValue).toHaveBeenCalledWith("latest");
    session.dispose();
    expect(mocks.modelDispose).not.toHaveBeenCalled();
  });

  it("owns a separate checkout references action and cursor subscription without replacing built-in shortcuts", () => {
    const onReferences = vi.fn();
    const onCursorPosition = vi.fn();
    const session = mount(
      document.createElement("div"),
      options({ onReferences, onCursorPosition }),
    );
    expect(onCursorPosition).toHaveBeenCalledWith({ lineNumber: 2, column: 8 });
    mocks.cursorListeners[0]?.({ position: { lineNumber: 4, column: 12 } });
    expect(onCursorPosition).toHaveBeenLastCalledWith({ lineNumber: 4, column: 12 });
    expect(mocks.actions).toHaveLength(1);
    const action = mocks.actions[0];
    expect(action?.id).toBe("octant.language.checkout-references");
    expect(action?.keybindings).toEqual([2048 | 512 | 70]);
    action?.run({ getPosition: () => ({ lineNumber: 4, column: 12 }) });
    expect(onReferences).toHaveBeenCalledExactlyOnceWith({ lineNumber: 4, column: 12 });
    session.dispose();
    session.dispose();
    expect(mocks.cursorDispose).toHaveBeenCalledOnce();
    expect(mocks.referenceDispose).toHaveBeenCalledOnce();
  });

  it("toggles a breakpoint from the glyph gutter or F9 only when the pane takes breakpoints, and draws them with the stopped line", () => {
    const plain = mount(document.createElement("div"), options());
    expect(mocks.editorCreate).toHaveBeenLastCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ glyphMargin: false }),
    );
    expect(mocks.mouseDownListeners).toHaveLength(0);
    plain.dispose();

    const onToggleBreakpoint = vi.fn();
    const session = mount(document.createElement("div"), options({ onToggleBreakpoint }));
    expect(mocks.editorCreate).toHaveBeenLastCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ glyphMargin: true }),
    );
    for (const listener of mocks.mouseDownListeners) {
      listener({ target: { type: 6, position: { lineNumber: 4 } } });
      listener({ target: { type: 2, position: { lineNumber: 3 } } });
    }
    expect(onToggleBreakpoint).toHaveBeenCalledExactlyOnceWith(3);
    const f9 = mocks.actions.find((action) => action.keybindings?.includes(67));
    f9?.run({ getPosition: () => ({ lineNumber: 7 }) });
    expect(onToggleBreakpoint).toHaveBeenLastCalledWith(7);

    session.setDebugDecorations?.({ breakpoints: [3], stoppedLine: 5 });
    expect(mocks.decorationsSet).toHaveBeenLastCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 3 }),
        options: expect.objectContaining({ glyphMarginClassName: "code-debug-breakpoint" }),
      }),
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 5 }),
        options: expect.objectContaining({
          isWholeLine: true,
          className: "code-debug-stopped-line",
        }),
      }),
    ]);
    session.setDebugDecorations?.({ breakpoints: [], unresolvedBreakpoints: [4] });
    expect(mocks.decorationsSet).toHaveBeenLastCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 4 }),
        options: expect.objectContaining({
          glyphMarginClassName: "code-debug-breakpoint-unresolved",
          glyphMarginHoverMessage: { value: "Unresolved breakpoint; review in Run and debug" },
        }),
      }),
    ]);
    session.dispose();
  });

  it("paints the editor in the app's light or dark theme and repaints it on a live switch", () => {
    const light = resolveEditorColorProjection({ mode: "light", tokens: DEFAULT_LIGHT_TOKENS });
    const dark = resolveEditorColorProjection({ mode: "dark", tokens: DEFAULT_DARK_TOKENS });
    const session = mount(document.createElement("div"), options({ colors: light }));

    expect(mocks.defineTheme).toHaveBeenLastCalledWith(
      "octant",
      expect.objectContaining({
        base: "vs",
        colors: expect.objectContaining({
          "editor.background": "#fdfcf9",
          "editor.foreground": "#37352f",
          // A find's matches wear the app's one search mark, their words in ink.
          "editor.findMatchBackground": SEARCH_HIT.current,
          "editor.findMatchForeground": "#37352f",
          "editor.findMatchHighlightBackground": `${SEARCH_HIT.match}e6`,
          "editor.findMatchHighlightForeground": "#37352f",
        }),
      }),
    );
    expect(mocks.editorCreate).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ theme: "octant", renderValidationDecorations: "on" }),
    );

    session.setColors?.(dark);
    expect(mocks.defineTheme).toHaveBeenLastCalledWith(
      "octant",
      expect.objectContaining({
        base: "vs-dark",
        colors: expect.objectContaining({
          "editor.background": "#131417",
          "editor.findMatchBackground": SEARCH_HIT.current,
          "editor.findMatchForeground": "#131417",
        }),
      }),
    );
    expect(mocks.setTheme).toHaveBeenLastCalledWith("octant");
    session.dispose();
  });

  it("draws every language in the app's own code colours and none of the editor's", () => {
    const light = resolveEditorColorProjection({ mode: "light", tokens: DEFAULT_LIGHT_TOKENS });
    const colors = resolveEditorColorProjection({ mode: "dark", tokens: DEFAULT_DARK_TOKENS });
    // Colours that already stand are not given to the editor again.
    const session = mount(document.createElement("div"), options({ colors: light }));
    session.setColors?.(colors);
    const [, theme] = mocks.defineTheme.mock.lastCall as [
      string,
      {
        readonly inherit: boolean;
        readonly rules: ReadonlyArray<{ readonly token: string; readonly foreground?: string }>;
        readonly colors: Readonly<Record<string, string>>;
      },
    ];
    // An inherited rule names one language, and the narrower rule wins.
    expect(theme.inherit).toBe(false);
    // A rule covers the narrower tokens under it, as the editor reads them.
    const inkOf = (token: string): string | undefined =>
      theme.rules
        .filter((rule) => token === rule.token || token.startsWith(`${rule.token}.`))
        .toSorted((left, right) => right.token.length - left.token.length)[0]?.foreground;
    expect({
      "keyword.ts": inkOf("keyword.ts"),
      "string.python": inkOf("string.python"),
      "type.identifier.ts": inkOf("type.identifier.ts"),
      "number.go": inkOf("number.go"),
      "comment.line.json": inkOf("comment.line.json"),
      "string.key.json": inkOf("string.key.json"),
      "string.value.json": inkOf("string.value.json"),
      "keyword.json": inkOf("keyword.json"),
      "identifier.ts": inkOf("identifier.ts"),
    }).toEqual({
      "keyword.ts": colors.codeKeyword,
      "string.python": colors.codeString,
      "type.identifier.ts": colors.codeName,
      "number.go": colors.codeValue,
      "comment.line.json": colors.codeComment,
      "string.key.json": colors.codeName,
      "string.value.json": colors.codeString,
      // `true` and `null` are values there, not words of the language.
      "keyword.json": colors.codeValue,
      "identifier.ts": undefined,
    });
    // Brackets are read, not counted by colour.
    expect(theme.colors["editorBracketHighlight.foreground1"]).toBe(colors.foreground);
    expect(theme.colors["editorBracketHighlight.foreground6"]).toBe(colors.foreground);
    session.dispose();
  });

  it("marks in the margin the lines the last commit does not have, and nothing once there are none", () => {
    const session = mount(document.createElement("div"), options());
    session.setChangedLines?.([
      { start: 2, end: 4 },
      { start: 9, end: 9 },
    ]);
    expect(mocks.decorationsSet).toHaveBeenLastCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 2, endLineNumber: 4 }),
        options: expect.objectContaining({ linesDecorationsClassName: "code-changed-line" }),
      }),
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 9, endLineNumber: 9 }),
      }),
    ]);
    session.setChangedLines?.([]);
    expect(mocks.decorationsSet).toHaveBeenLastCalledWith([]);
    session.dispose();
  });

  it("colours a reply's JSON before any JSON file was open", async () => {
    const colors = resolveEditorColorProjection({ mode: "dark", tokens: DEFAULT_DARK_TOKENS });
    expect(await colorizeCode('{ "retries": 3 }', "json", colors)).toBe("<span>coloured</span>");
    await colorizeCode("{}", "JSON", colors);
    expect(mocks.registerTokensProviderFactory).toHaveBeenCalledTimes(1);
    const [language, factory] = mocks.registerTokensProviderFactory.mock.calls[0] as [
      string,
      {
        readonly create: () => Promise<{
          readonly getInitialState: () => unknown;
          readonly tokenize: (
            line: string,
            state: unknown,
          ) => { readonly tokens: ReadonlyArray<{ readonly scopes: string }> };
        }>;
      },
    ];
    expect(language).toBe("json");
    // The editor's own reader, whose names the code colours are given by.
    const reader = await factory.create();
    const { tokens } = reader.tokenize('{ "retries": 3, "on": true }', reader.getInitialState());
    expect(tokens.map((token) => token.scopes)).toEqual(
      expect.arrayContaining(["string.key.json", "number.json", "keyword.json"]),
    );
  });

  it("boxes the current line only while the editor has the keyboard", () => {
    const session = mount(document.createElement("div"), options());
    expect(mocks.editorCreate).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ renderLineHighlightOnlyWhenFocus: true }),
    );
    session.dispose();
  });

  it("draws the editor's scrollbar as a pane draws its own: the same thumb in the same lane, in the scrollbar's theme roles, with no shadow and no outline", () => {
    const light = resolveEditorColorProjection({ mode: "light", tokens: DEFAULT_LIGHT_TOKENS });
    const dark = resolveEditorColorProjection({ mode: "dark", tokens: DEFAULT_DARK_TOKENS });
    const session = mount(document.createElement("div"), options({ colors: dark }));

    expect(mocks.editorCreate).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        scrollbar: {
          vertical: "auto",
          horizontal: "auto",
          verticalScrollbarSize: 10,
          horizontalScrollbarSize: 10,
          verticalSliderSize: 6,
          horizontalSliderSize: 6,
          useShadows: false,
        },
        overviewRulerBorder: false,
        hideCursorInOverviewRuler: true,
        minimap: { enabled: false },
      }),
    );

    session.setColors?.(light);
    expect(mocks.defineTheme).toHaveBeenLastCalledWith(
      "octant",
      expect.objectContaining({
        colors: expect.objectContaining({
          "scrollbarSlider.background": "#bdb8ac",
          "scrollbarSlider.hoverBackground": "#75716a",
          "scrollbarSlider.activeBackground": "#75716a",
        }),
      }),
    );
    session.setColors?.(dark);
    expect(mocks.defineTheme).toHaveBeenLastCalledWith(
      "octant",
      expect.objectContaining({
        colors: expect.objectContaining({
          "scrollbarSlider.background": "#45464d",
          "scrollbarSlider.hoverBackground": "#8c8c92",
          "scrollbarSlider.activeBackground": "#8c8c92",
        }),
      }),
    );
    session.dispose();
  });

  it("keeps the editor's thumb on screen where the system keeps a strip for scrollbars", () => {
    // A scroller that gives up width to its scrollbar is how a page can tell:
    // where the system floats scrollbars the two widths are equal.
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(50);
    const before = document.body.childElementCount;
    try {
      mount(document.createElement("div"), options()).dispose();
    } finally {
      width.mockRestore();
    }

    expect(mocks.editorCreate).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        scrollbar: expect.objectContaining({ vertical: "visible", horizontal: "visible" }),
      }),
    );
    expect(document.body.childElementCount).toBe(before);
  });

  it("draws a comparison's scrollbars the same way and keeps no strip beside it for a map of the changes", () => {
    const session = mountDiff(document.createElement("div"), {
      language: "markdown",
      modelUriBase: "octant-code://checkout-opaque/diff-opaque",
      original: "before",
      modified: "after",
      renderSideBySide: true,
    });

    expect(mocks.diffCreate).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        scrollbar: expect.objectContaining({
          verticalScrollbarSize: 10,
          horizontalScrollbarSize: 10,
          verticalSliderSize: 6,
          horizontalSliderSize: 6,
          useShadows: false,
        }),
        overviewRulerBorder: false,
        hideCursorInOverviewRuler: true,
        renderOverviewRuler: false,
        minimap: { enabled: false },
      }),
    );
    session.dispose();
  });

  it("projects editor typography at mount and on live updates", () => {
    const session = mount(
      document.createElement("div"),
      options({
        typography: {
          fontFamily: "Source Code Pro",
          fontSize: 15,
          fontWeight: 500,
          lineHeight: 1.8,
          fontLigatures: false,
        },
      }),
    );

    expect(mocks.editorCreate).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        fontFamily: "Source Code Pro",
        fontSize: 15,
        fontWeight: "500",
        lineHeight: 1.8,
        fontLigatures: false,
      }),
    );
    session.setTypography?.({
      fontFamily: "Fira Code",
      fontSize: 16,
      fontWeight: 600,
      lineHeight: 2,
      fontLigatures: true,
    });
    expect(mocks.editorUpdateOptions).toHaveBeenLastCalledWith({
      fontFamily: "Fira Code",
      fontSize: 16,
      fontWeight: "600",
      lineHeight: 2,
      fontLigatures: true,
    });
    session.dispose();
  });

  it("retains a shared model until every pane using its opaque URI is disposed", () => {
    mocks.getModel.mockReturnValueOnce(null);
    const first = mount(document.createElement("div"), options());
    const second = mount(document.createElement("div"), options());

    first.dispose();
    expect(mocks.modelDispose).not.toHaveBeenCalled();

    second.dispose();
    expect(mocks.modelDispose).toHaveBeenCalledOnce();
  });

  it("does not report controlled values as user edits", () => {
    const onChange = vi.fn();
    const session = mount(document.createElement("div"), options({ onChange }));

    onChange.mockClear();
    session.setValue("authoritative");
    expect(onChange).not.toHaveBeenCalled();

    mocks.value = "user edit";
    for (const listener of mocks.changeListeners) listener();
    expect(onChange).toHaveBeenCalledWith("user edit");
    session.dispose();
  });

  it("shows only the server's diagnostics on a model it serves, and lets the worker's back when it stops", () => {
    mocks.markers.clear();
    const session = mount(document.createElement("div"), options({ language: "typescript" }));
    mocks.markers.set("typescript", [{ message: "single-file guess" }]);

    session.setLanguageMarkers?.([
      {
        range: { startLineNumber: 2, startColumn: 14, endLineNumber: 2, endColumn: 19 },
        severity: "error",
        message: "Type 'string' is not assignable to type 'number'.",
        source: "typescript",
      },
    ]);
    expect(mocks.markers.get("typescript")).toEqual([]);
    expect(mocks.markers.get("octant-language")).toEqual([
      {
        startLineNumber: 2,
        startColumn: 14,
        endLineNumber: 2,
        endColumn: 19,
        severity: 8,
        message: "Type 'string' is not assignable to type 'number'.",
        source: "typescript",
      },
    ]);

    // The worker revalidates after an edit; its markers are cleared again.
    mocks.markers.set("typescript", [{ message: "single-file guess" }]);
    for (const listener of mocks.markerListeners) listener([modelUri]);
    expect(mocks.markers.get("typescript")).toEqual([]);

    session.setLanguageMarkers?.(undefined);
    expect(mocks.markers.get("octant-language")).toEqual([]);
    mocks.markers.set("typescript", [{ message: "single-file guess" }]);
    for (const listener of mocks.markerListeners) listener([modelUri]);
    expect(mocks.markers.get("typescript")).toEqual([{ message: "single-file guess" }]);
    session.dispose();
  });

  it("hands a definition in another file back to the pane rather than opening a model for it", async () => {
    const open = vi.fn();
    const session = mount(
      document.createElement("div"),
      options({
        language: "typescript",
        languageBridge: {
          definitions: async () => [
            {
              kind: "other-file",
              path: "src/greet.ts",
              range: { startLineNumber: 5, startColumn: 17, endLineNumber: 5, endColumn: 22 },
            },
          ],
          open,
        },
      }),
    );
    const provider = mocks.definitionProviders.at(-1);
    const opener = mocks.openers.at(-1);
    if (provider === undefined || opener === undefined) throw new Error("bridging not installed");

    const locations = await provider.provideDefinition(
      mocks.model,
      { lineNumber: 1, column: 8 },
      { isCancellationRequested: false },
    );
    const [location] = locations ?? [];
    expect(location?.uri).toEqual({ scheme: "octant-code-definition", path: "/file/src/greet.ts" });

    expect(
      opener.openCodeEditor(mocks.editor, location?.uri, {
        startLineNumber: 5,
        startColumn: 17,
        endLineNumber: 5,
        endColumn: 17,
      }),
    ).toBe(true);
    expect(open).toHaveBeenCalledWith({
      kind: "other-file",
      path: "src/greet.ts",
      range: { startLineNumber: 5, startColumn: 17, endLineNumber: 5, endColumn: 17 },
    });
    // Anything else Monaco opens is left to Monaco.
    expect(opener.openCodeEditor(mocks.editor, { scheme: "file", path: "/etc/hosts" })).toBe(false);
    session.dispose();
  });

  it("keeps Monaco's single-file guess out of a served file's definitions, and answers with it for a file no server serves", async () => {
    const session = mount(
      document.createElement("div"),
      options({
        language: "typescript",
        languageBridge: { definitions: async () => undefined, open: vi.fn() },
      }),
    );
    // The worker's own provider never registers, so it cannot add a second
    // answer beside the server's.
    expect(mocks.modeConfigurations).toEqual([
      ["typescript", { definitions: false, hovers: true }],
      ["javascript", { definitions: false, hovers: true }],
    ]);
    const provider = mocks.definitionProviders.at(-1);
    if (provider === undefined) throw new Error("bridging not installed");
    mocks.workerDefinitions = [
      { fileName: modelUri.toString(), textSpan: { start: 16, length: 5 } },
      { fileName: "file:///lib.es5.d.ts", textSpan: { start: 0, length: 4 } },
    ];

    const locations = await provider.provideDefinition(
      mocks.model,
      { lineNumber: 1, column: 8 },
      { isCancellationRequested: false },
    );
    expect(locations).toEqual([
      {
        uri: modelUri,
        range: { startLineNumber: 1, startColumn: 17, endLineNumber: 1, endColumn: 22 },
      },
    ]);
    session.dispose();
  });
});

function options(
  overrides: Partial<Parameters<typeof mount>[1]> = {},
): Parameters<typeof mount>[1] {
  return {
    language: "markdown",
    modelUri: "octant-code://checkout-opaque/file-opaque",
    onChange: vi.fn(),
    readOnly: false,
    value: "stale",
    ...overrides,
  };
}
