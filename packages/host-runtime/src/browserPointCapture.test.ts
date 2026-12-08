import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  captureBrowserFeedbackPoint,
  pickReadsAddress,
  type BrowserFeedbackCapturePort,
} from "./browserPointCapture";

function fixture() {
  let current = true;
  let node = 42;
  let frame = "top";
  let blocked = false;
  let closedShadow = false;
  let zoomed = false;
  let screenshot: (() => Promise<unknown>) | undefined;
  // What page scripts set on the picked node, by handle: a Vue 3 development build.
  const pageObjects: Record<string, ReadonlyArray<Record<string, unknown>>> = {
    "page-node": [
      { name: "__vueParentComponent", value: { type: "object", objectId: "instance" } },
      { name: "onclick", value: { type: "object", subtype: "null", value: null } },
    ],
    instance: [
      { name: "type", value: { type: "object", objectId: "type" } },
      { name: "uid", value: { type: "number", value: 3 } },
    ],
    type: [
      {
        name: "setup",
        value: { type: "function", objectId: "setup", description: "function setup() {}" },
      },
      { name: "__name", value: { type: "string", value: "SaveButton" } },
      { name: "__file", value: { type: "string", value: "/repo/src/SaveButton.vue" } },
      // An accessor is listed without a value and never called.
      { name: "secret", get: { type: "function", objectId: "getter" } },
    ],
  };
  let exceptionDetails: unknown = {};
  const sensitive = vi.fn(async () => false);
  const send = vi.fn(
    async (method: string, _parameters?: Record<string, unknown>): Promise<unknown> => {
      if (method === "DOM.getDocument")
        return {
          root: {
            nodeName: "#document",
            children: closedShadow
              ? [
                  {
                    nodeName: "DIV",
                    shadowRoots: [{ nodeName: "#document-fragment", shadowRootType: "closed" }],
                  },
                ]
              : [],
          },
        };
      if (method === "Page.getFrameTree")
        return {
          frameTree: {
            frame: {
              id: "top",
              loaderId: "document-1",
              url: "https://example.com/page?token=credential",
            },
          },
        };
      if (method === "Page.getLayoutMetrics")
        return {
          cssVisualViewport: {
            // At 150% a 1000 x 800 view is this many CSS pixels.
            clientWidth: zoomed ? 666.67 : 640,
            clientHeight: zoomed ? 533.33 : 480,
            pageX: 0,
            pageY: 100,
            offsetX: 0,
            offsetY: 0,
            scale: 1,
          },
        };
      if (method === "DOM.getNodeForLocation") return { frameId: frame, backendNodeId: node };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
      if (method === "Runtime.evaluate" && _parameters?.returnByValue === false)
        return { result: { type: "object", subtype: "node", objectId: "isolated-node" } };
      if (method === "DOM.describeNode")
        return _parameters?.objectId === "isolated-node" ? { node: { backendNodeId: node } } : {};
      if (method === "DOM.resolveNode")
        return _parameters?.backendNodeId === node && !("executionContextId" in _parameters)
          ? { object: { type: "object", subtype: "node", objectId: "page-node" } }
          : {};
      if (method === "Runtime.getProperties")
        return { result: pageObjects[String(_parameters?.objectId)] ?? [] };
      if (method === "Runtime.getExceptionDetails")
        return _parameters?.errorObjectId === "creation-stack" ? { exceptionDetails } : {};
      if (method === "Runtime.releaseObjectGroup") return {};
      if (method === "Runtime.evaluate")
        return {
          result: {
            value: {
              title: "Example",
              read: {
                element: {
                  selector: "#save",
                  role: "button",
                  text: "Save",
                  bounds: { x: 0.25, y: 0.25, width: 0.1, height: 0.1 },
                },
                context: {
                  viewport: zoomed
                    ? { width: 666.67, height: 533.33 }
                    : { width: 640, height: 480 },
                  tag: "button",
                  ancestors: ["main"],
                  children: [],
                  styles: [{ property: "color", value: "rgb(0, 0, 0)" }],
                  omissions: blocked ? ["crop-withheld-for-uninspected-region"] : [],
                },
                // Rounded outward, a crop at the edge ends a fraction past it.
                cropBounds: zoomed
                  ? { x: 600, y: 500, width: 67, height: 134 }
                  : { x: 136, y: 196, width: 112, height: 96 },
                cropBlocked: blocked,
              },
            },
          },
        };
      if (method === "Page.captureScreenshot") return screenshot?.() ?? { data: "/9j/AA==" };
      throw new Error(`Unexpected protocol method ${method}`);
    },
  );
  const port: BrowserFeedbackCapturePort = {
    send,
    sensitive,
    current: () => current,
    admits: (url) => new URL(url).origin === "https://example.com",
    digest: (value) => createHash("sha256").update(value).digest("hex"),
  };
  return {
    port,
    send,
    sensitive,
    retire: () => {
      current = false;
    },
    replaceNode: () => {
      node += 1;
    },
    crossFrame: () => {
      frame = "unapproved-child";
    },
    zoom: () => {
      zoomed = true;
    },
    closeShadow: () => {
      closedShadow = true;
    },
    opaqueCrop: () => {
      blocked = true;
    },
    holdScreenshot: (effect: () => Promise<unknown>) => {
      screenshot = effect;
    },
    /** A React 19 development build whose creation stack answers `details`. */
    react19: (details: unknown) => {
      exceptionDetails = details;
      pageObjects["page-node"] = [
        { name: "__reactFiber$k3x9", value: { type: "object", objectId: "fiber" } },
      ];
      pageObjects.fiber = [
        { name: "_debugOwner", value: { type: "object", objectId: "owner" } },
        {
          name: "_debugStack",
          value: { type: "object", subtype: "error", objectId: "creation-stack" },
        },
      ];
      pageObjects.owner = [{ name: "type", value: { type: "function", objectId: "owner-type" } }];
      pageObjects["owner-type"] = [
        { name: "name", value: { type: "string", value: "CheckoutButton" } },
      ];
    },
  };
}

describe("host point capture", () => {
  it("binds bounded DOM/style data and the crop to one document/node/viewport", async () => {
    const f = fixture();
    const result = await captureBrowserFeedbackPoint(
      f.port,
      { x: 0.3, y: 0.3 },
      new AbortController().signal,
    );
    expect(result.status).toBe("described");
    if (result.status !== "described") throw new Error("Missing capture");
    expect(result.element.context?.captureId).toMatch(/^[a-f0-9]{64}$/);
    expect(result.element.context?.styles).toEqual([{ property: "color", value: "rgb(0, 0, 0)" }]);
    expect(result.url).toBe("https://example.com/page?token=redacted");
    expect(result.cropDataUrl).toBe("data:image/jpeg;base64,/9j/AA==");
    expect(f.send).toHaveBeenCalledWith("Page.captureScreenshot", {
      format: "jpeg",
      quality: 60,
      captureBeyondViewport: false,
      clip: { x: 136, y: 196, width: 112, height: 96, scale: 1 },
    });
  });

  it("describes the element under a picked point when the page is zoomed and its CSS viewport is not a whole number of pixels", async () => {
    const f = fixture();
    f.zoom();
    const result = await captureBrowserFeedbackPoint(
      f.port,
      { x: 0.5, y: 0.5 },
      new AbortController().signal,
    );
    if (result.status !== "described") throw new Error(`Capture ${result.status}`);
    expect(result.element.context?.viewport).toEqual({ width: 667, height: 533 });
    expect(f.send).toHaveBeenCalledWith("DOM.getNodeForLocation", {
      x: 333,
      y: 266,
      includeUserAgentShadowDOM: false,
      ignorePointerEventsNone: false,
    });
  });

  it("withholds a crop when a native closed root on an ordinary element hides editable descendants", async () => {
    const f = fixture();
    f.closeShadow();
    const result = await captureBrowserFeedbackPoint(
      f.port,
      { x: 0.3, y: 0.3 },
      new AbortController().signal,
    );
    if (result.status !== "described") throw Error("Missing safe context");
    expect(result.cropDataUrl).toBeUndefined();
    expect(result.element.context?.omissions).toContain("crop-withheld-for-uninspected-region");
    expect(f.send.mock.calls.some(([method]) => method === "Page.captureScreenshot")).toBe(false);
  });

  it("does not enter a child frame merely because CDP can hit its node", async () => {
    const f = fixture();
    f.crossFrame();
    expect(
      await captureBrowserFeedbackPoint(f.port, { x: 0.3, y: 0.3 }, new AbortController().signal),
    ).toEqual({ status: "unavailable", reason: "frame-unavailable" });
    expect(f.send.mock.calls.some(([method]) => method === "Runtime.evaluate")).toBe(false);
    expect(f.send.mock.calls.some(([method]) => method === "Page.captureScreenshot")).toBe(false);
  });

  it("withholds an opaque overlapping frame crop while retaining the bounded top-frame context", async () => {
    const f = fixture();
    f.opaqueCrop();
    const result = await captureBrowserFeedbackPoint(
      f.port,
      { x: 0.3, y: 0.3 },
      new AbortController().signal,
    );
    if (result.status !== "described") throw new Error("Missing capture");
    expect(result.cropDataUrl).toBeUndefined();
    expect(result.element.context?.omissions).toContain("crop-withheld-for-uninspected-region");
    expect(f.send.mock.calls.some(([method]) => method === "Page.captureScreenshot")).toBe(false);
  });

  it("refuses an identical-description replacement node between DOM and screenshot", async () => {
    const f = fixture();
    f.holdScreenshot(async () => {
      f.replaceNode();
      return { data: "/9j/AA==" };
    });
    expect(
      await captureBrowserFeedbackPoint(f.port, { x: 0.3, y: 0.3 }, new AbortController().signal),
    ).toEqual({ status: "unavailable", reason: "page-changed" });
  });

  it("settles a hung screenshot on abort and never publishes its later bytes", async () => {
    const f = fixture();
    let release: ((value: unknown) => void) | undefined;
    f.holdScreenshot(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const abort = new AbortController();
    const result = captureBrowserFeedbackPoint(f.port, { x: 0.3, y: 0.3 }, abort.signal);
    await vi.waitFor(() => expect(release).toBeDefined());
    abort.abort();
    await expect(result).resolves.toEqual({ status: "unavailable", reason: "page-changed" });
    release?.({ data: "/9j/AA==" });
    await Promise.resolve();
    expect(f.send.mock.calls.filter(([method]) => method === "Runtime.evaluate")).toHaveLength(1);
  });

  it.each(["before", "after"] as const)(
    "withholds all output when credential observation pauses %s the crop",
    async (phase) => {
      const f = fixture();
      if (phase === "before") f.sensitive.mockResolvedValue(true);
      else
        f.holdScreenshot(async () => {
          f.sensitive.mockResolvedValue(true);
          return { data: "/9j/AA==" };
        });
      expect(
        await captureBrowserFeedbackPoint(f.port, { x: 0.3, y: 0.3 }, new AbortController().signal),
      ).toEqual({ status: "unavailable", reason: "observation-paused" });
      if (phase === "before") expect(f.send).not.toHaveBeenCalled();
    },
  );

  it("withholds output if current host ownership retires after native work completes", async () => {
    const f = fixture();
    f.holdScreenshot(async () => {
      f.retire();
      return { data: "/9j/AA==" };
    });
    expect(
      await captureBrowserFeedbackPoint(f.port, { x: 0.3, y: 0.3 }, new AbortController().signal),
    ).toEqual({ status: "unavailable", reason: "page-changed" });
  });

  const pickedElement = { x: 0.3, y: 0.3 };
  const listed = (send: ReturnType<typeof fixture>["send"]) =>
    send.mock.calls.filter(([method]) => method === "Runtime.getProperties").length;

  it("names the picked element's component from its page-world node", async () => {
    const f = fixture();
    const result = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
      true,
      { propertyReads: 32, depth: 8 },
    );
    expect(result).toMatchObject({
      status: "described",
      component: {
        framework: "vue",
        name: "SaveButton",
        source: { file: "/repo/src/SaveButton.vue" },
      },
    });
    // Read once, on the second read, and every handle released.
    expect(listed(f.send)).toBe(3);
    // Only the read that lists the component keeps the element, and it forgets it.
    const reads = f.send.mock.calls.filter(
      ([method, parameters]) =>
        method === "Runtime.evaluate" && String(parameters?.expression).includes('"viewportWidth"'),
    );
    expect(
      reads.map(([, parameters]) => String(parameters?.expression).includes('"keep":true')),
    ).toEqual([false, true]);
    expect(f.send).toHaveBeenCalledWith("Runtime.evaluate", {
      contextId: 7,
      returnByValue: true,
      expression: "delete globalThis.octantPickedElement",
    });
    expect(f.send).toHaveBeenCalledWith("Runtime.releaseObjectGroup", {
      objectGroup: "octant-element-component",
    });
  });

  it("stops after the set number of property reads and still answers the pick", async () => {
    const f = fixture();
    const result = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
      true,
      { propertyReads: 2, depth: 8 },
    );
    expect(result.status).toBe("described");
    expect(result.status === "described" && result.component).toBeUndefined();
    expect(listed(f.send)).toBe(2);
  });

  it("follows objects only as deep as the set depth", async () => {
    const f = fixture();
    const shallow = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
      true,
      { propertyReads: 32, depth: 1 },
    );
    expect(shallow.status).toBe("described");
    expect(shallow.status === "described" && shallow.component).toBeUndefined();
    expect(listed(f.send)).toBe(2);

    const deep = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
      true,
      { propertyReads: 32, depth: 2 },
    );
    expect(deep.status === "described" && deep.component?.name).toBe("SaveButton");
  });

  // What a desktop page's error answers when it was created before the read
  // attached the debugger: no structured frames, only the page's stack text.
  const unrecordedStack = {
    exceptionId: 1,
    text: "Error: react-stack-top-frame",
    lineNumber: -1,
    columnNumber: -1,
    exception: {
      type: "object",
      subtype: "error",
      className: "Error",
      description: [
        "Error: react-stack-top-frame",
        "    at exports.jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=1:250:13)",
        "    at CheckoutButton (http://localhost:5173/src/Checkout.tsx?t=17:42:7)",
      ].join("\n"),
    },
  };

  it("reads a React 19 component's file and line from the stack text when the debugger recorded no frames", async () => {
    const f = fixture();
    f.react19(unrecordedStack);
    const result = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
      true,
      { propertyReads: 32, depth: 8 },
    );
    expect(result).toMatchObject({
      status: "described",
      component: {
        framework: "react",
        name: "CheckoutButton",
        source: { file: "/src/Checkout.tsx", line: 42 },
      },
    });
    expect(result.status === "described" && result.component?.source?.column).toBeUndefined();
    expect(
      f.send.mock.calls.filter(([method]) => method === "Runtime.getExceptionDetails"),
    ).toHaveLength(1);
  });

  it("counts the creation stack as one property read", async () => {
    const f = fixture();
    f.react19(unrecordedStack);
    // The node, fiber, owner and type take four reads; the stack is the fifth.
    const short = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
      true,
      { propertyReads: 4, depth: 8 },
    );
    expect(short.status === "described" && short.component).toBeUndefined();
    expect(f.send.mock.calls.map(([method]) => method)).not.toContain(
      "Runtime.getExceptionDetails",
    );
    const enough = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
      true,
      { propertyReads: 5, depth: 8 },
    );
    expect(enough.status === "described" && enough.component?.source?.line).toBe(42);
  });

  it("a note's read asks for no page-world object", async () => {
    const f = fixture();
    const note = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
    );
    // A budget without the picker's markup read is ignored too.
    const unmarked = await captureBrowserFeedbackPoint(
      f.port,
      pickedElement,
      new AbortController().signal,
      false,
      { propertyReads: 32, depth: 8 },
    );
    for (const result of [note, unmarked]) {
      expect(result.status).toBe("described");
      expect(result.status === "described" && result.component).toBeUndefined();
    }
    const methods = f.send.mock.calls.map(([method]) => method);
    expect(methods).not.toContain("DOM.resolveNode");
    expect(methods).not.toContain("Runtime.getProperties");
    expect(
      f.send.mock.calls.some(
        ([method, parameters]) =>
          method === "Runtime.evaluate" && String(parameters?.expression).includes('"keep":true'),
      ),
    ).toBe(false);
  });
});

/**
 * A top page whose click lands on an iframe 100 px in and 50 px down; the
 * child frame runs in the page's process, or in its own with its own session.
 */
function framedPage(options: {
  readonly topUrl?: string;
  readonly childUrl?: string;
  readonly remote?: boolean;
  readonly admits?: (url: string) => boolean;
  /** How the read inside the child frame fails, if it does. */
  readonly childFails?: "exception" | "detached" | "invalid" | "offset";
  /** The top page is pinch-zoomed between the pick's two reads. */
  readonly zoomsBetweenReads?: boolean;
}) {
  const topUrl = options.topUrl ?? "https://example.com/app";
  const childUrl = options.childUrl ?? "https://widgets.example.net/panel?token=secret";
  const child = { id: "child", loaderId: "child-document", url: childUrl };
  let layouts = 0;
  const send = vi.fn(
    async (
      method: string,
      parameters?: Record<string, unknown>,
      session?: string,
    ): Promise<unknown> => {
      if (
        options.childFails === "detached" &&
        session === "child-session" &&
        method !== "Page.getFrameTree"
      )
        throw new Error("Target closed.");
      if (method === "Page.getFrameTree")
        return session === "child-session"
          ? { frameTree: { frame: child } }
          : {
              frameTree: {
                frame: { id: "top", loaderId: "top-document", url: topUrl },
                childFrames: options.remote === true ? [] : [{ frame: child }],
              },
            };
      if (method === "Page.getLayoutMetrics") {
        layouts += 1;
        return {
          cssVisualViewport: {
            clientWidth: 640,
            clientHeight: 480,
            pageX: 0,
            pageY: 0,
            scale: options.zoomsBetweenReads === true && layouts > 1 ? 2 : 1,
          },
        };
      }
      if (method === "DOM.getNodeForLocation")
        return { frameId: options.remote === true ? "top" : "child", backendNodeId: 7 };
      if (method === "Page.createIsolatedWorld")
        return { executionContextId: parameters?.frameId === "top" ? 10 : 11 };
      if (method === "Runtime.evaluate") {
        const expression = String(parameters?.expression);
        if (parameters?.returnByValue === false)
          return { result: { objectId: `kept-${String(parameters.contextId)}` } };
        if (expression.startsWith("(() => { const frame = globalThis.octantPickedElement")) {
          if (options.childFails === "offset") throw new Error("Target closed.");
          return {
            result: { value: { x: 100, y: 50, scaleX: 1, scaleY: 1, width: 300, height: 200 } },
          };
        }
        if (expression === "delete globalThis.octantPickedElement") return { result: {} };
        if (parameters?.contextId === 10)
          return { result: { value: { title: "App", read: { frame: true } } } };
        if (options.childFails === "exception") return { exceptionDetails: { text: "Uncaught" } };
        if (options.childFails === "invalid")
          return { result: { value: { title: "Panel", read: { element: null } } } };
        return {
          result: {
            value: {
              title: "Panel",
              read: {
                element: {
                  selector: "#buy",
                  role: "button",
                  bounds: { x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
                },
                context: {
                  viewport: { width: 300, height: 200 },
                  tag: "button",
                  ancestors: [],
                  children: [],
                  styles: [],
                  omissions: [],
                },
                cropBounds: { x: 0, y: 0, width: 10, height: 10 },
                cropBlocked: false,
                markup: { html: '<button id="buy">Buy</button>', truncated: false },
              },
            },
          },
        };
      }
      if (method === "DOM.describeNode")
        return parameters?.objectId === "kept-10"
          ? { node: { frameId: "child", backendNodeId: 5 } }
          : { node: { backendNodeId: 9 } };
      if (method === "Runtime.releaseObjectGroup") return {};
      throw new Error(`Unexpected protocol method ${method}`);
    },
  );
  const port: BrowserFeedbackCapturePort = {
    send,
    sensitive: async () => false,
    current: () => true,
    admits: options.admits ?? pickReadsAddress,
    frameSession: async (frameId) =>
      options.remote === true && frameId === "child" ? "child-session" : undefined,
    digest: (value) => createHash("sha256").update(value).digest("hex"),
  };
  return { port, send };
}

const pick = (port: BrowserFeedbackCapturePort) =>
  captureBrowserFeedbackPoint(port, { x: 0.3, y: 0.3 }, new AbortController().signal, true);

describe("picking inside a child frame", () => {
  it("picks an element inside a same-process child frame and names the frame", async () => {
    const f = framedPage({});
    const result = await pick(f.port);
    expect(result).toMatchObject({
      status: "described",
      element: { selector: "#buy" },
      markup: { html: '<button id="buy">Buy</button>' },
      url: "https://example.com/app",
      title: "App",
      frameUrl: "https://widgets.example.net/panel?token=redacted",
    });
    expect(result.status === "described" && result.cropDataUrl).toBeUndefined();
    // The reader in the frame got the frame-local point, through the page's own session.
    const childRead = f.send.mock.calls.find(
      ([method, parameters]) => method === "Runtime.evaluate" && parameters?.contextId === 11,
    );
    expect(String(childRead?.[1]?.expression)).toContain('"x":92,"y":94');
    expect(childRead?.[2]).toBeUndefined();
  });

  it("picks an element inside a frame in another process through that frame's session", async () => {
    const f = framedPage({ remote: true });
    expect(await pick(f.port)).toMatchObject({
      status: "described",
      frameUrl: "https://widgets.example.net/panel?token=redacted",
    });
    expect(f.send).toHaveBeenCalledWith(
      "Page.createIsolatedWorld",
      expect.objectContaining({ frameId: "child" }),
      "child-session",
    );
  });

  it("picks inside a frame on an origin the page is not approved for", async () => {
    const f = framedPage({
      admits: (url) => new URL(url).origin === "https://example.com",
      childUrl: "https://elsewhere.example.org/embed",
    });
    expect(await pick(f.port)).toMatchObject({
      status: "described",
      frameUrl: "https://elsewhere.example.org/embed",
    });
  });

  it("refuses a pick in a frame that is not http or https", async () => {
    for (const childUrl of ["data:text/html,<button>x</button>", "chrome-extension://abc/x.html"])
      expect(await pick(framedPage({ childUrl }).port)).toEqual({
        status: "unavailable",
        reason: "child-frame-unavailable",
      });
    // A frame in another process the host cannot reach is refused the same way.
    const unreachable = framedPage({ remote: true });
    expect(await pick({ ...unreachable.port, frameSession: async () => undefined })).toEqual({
      status: "unavailable",
      reason: "child-frame-unavailable",
    });
    // A srcdoc frame in its parent's process reads as its parent's address.
    expect(await pick(framedPage({ childUrl: "about:srcdoc" }).port)).toMatchObject({
      status: "described",
      frameUrl: "https://example.com/app",
    });
  });

  it("says the frame cannot be read when the read inside it fails", async () => {
    expect(await pick(framedPage({ childFails: "exception" }).port)).toEqual({
      status: "unavailable",
      reason: "child-frame-unavailable",
    });
    expect(await pick(framedPage({ childFails: "invalid" }).port)).toEqual({
      status: "unavailable",
      reason: "child-frame-unavailable",
    });
    expect(await pick(framedPage({ remote: true, childFails: "detached" }).port)).toEqual({
      status: "unavailable",
      reason: "child-frame-unavailable",
    });
  });

  it("forgets what the reader kept in every world the pick made, whether it succeeds or fails", async () => {
    const forgotten = (send: ReturnType<typeof framedPage>["send"]) =>
      send.mock.calls
        .filter(
          ([method, parameters]) =>
            method === "Runtime.evaluate" &&
            parameters?.expression === "delete globalThis.octantPickedElement",
        )
        .map(([, parameters]) => parameters?.contextId);
    const picked = framedPage({});
    expect(await pick(picked.port)).toMatchObject({ status: "described" });
    // Two reads, each through the top page's frame element into the frame.
    expect(forgotten(picked.send)).toEqual([10, 11, 10, 11]);
    // The frame element was kept on the top page's world before the frame's
    // offset could be read.
    const failed = framedPage({ childFails: "offset" });
    expect(await pick(failed.port)).toEqual({
      status: "unavailable",
      reason: "child-frame-unavailable",
    });
    expect(forgotten(failed.send)).toEqual([10]);
  });

  it("blames the top page, not the frame, when the second read fails before reaching the frame", async () => {
    expect(await pick(framedPage({ zoomsBetweenReads: true }).port)).toEqual({
      status: "unavailable",
      reason: "capture-unavailable",
    });
  });

  it("picks on a top page the context has not approved and refuses one that is not http or https", async () => {
    expect(
      await pick(framedPage({ topUrl: "https://unapproved.example.org/" }).port),
    ).toMatchObject({ status: "described" });
    expect(await pick(framedPage({ topUrl: "file:///Users/someone/page.html" }).port)).toEqual({
      status: "unavailable",
      reason: "frame-unavailable",
    });
  });

  it("a note's read still refuses a top page the context has not approved", async () => {
    const f = framedPage({
      topUrl: "https://unapproved.example.org/",
      admits: (url) => new URL(url).origin === "https://example.com",
    });
    expect(
      await captureBrowserFeedbackPoint(f.port, { x: 0.3, y: 0.3 }, new AbortController().signal),
    ).toEqual({ status: "unavailable", reason: "frame-unavailable" });
  });
});
