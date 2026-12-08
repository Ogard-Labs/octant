import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  captureBrowserFeedbackPoint,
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
