import {
  MAX_BROWSER_ELEMENT_MARKUP_CHARACTERS,
  type BrowserElementComponent,
  MAX_PRODUCT_FEEDBACK_CROP_CHARACTERS,
  decodeProductFeedbackElement,
  type BrowserElementMarkup,
  type ProductFeedbackElement,
} from "@octant/contracts/product-feedback";
import {
  beginComponentWalk,
  browserFrameContentOffset,
  redactedBrowserUrl,
  readBrowserFeedbackElement,
  walkComponentCreationStack,
  walkComponentProperties,
  type ComponentWalkStep,
  type PageCallFrame,
  type PageObjectProperty,
} from "@octant/domain";

export type BrowserFeedbackPointObservation =
  | {
      readonly status: "described";
      readonly element: Omit<
        Extract<ProductFeedbackElement, { readonly kind: "browser-element" }>,
        "kind" | "url" | "title"
      >;
      readonly cropDataUrl?: string;
      readonly url?: string;
      readonly title?: string;
      readonly markup?: BrowserElementMarkup;
      /** Read for the picker only; a note never carries it. */
      readonly component?: BrowserElementComponent;
      /** The child frame a pick was made in, its address redacted. */
      readonly frameUrl?: string;
    }
  | { readonly status: "no-element" }
  | {
      readonly status: "unavailable";
      readonly reason:
        | "page-changed"
        | "observation-paused"
        | "frame-unavailable"
        | "child-frame-unavailable"
        | "capture-unavailable";
    };

/**
 * How far the picker's component read may go: own property lists asked for and
 * objects followed from the node (Settings › Limits). A note never reads one.
 */
export interface BrowserComponentReadBudget {
  readonly propertyReads: number;
  readonly depth: number;
}

/** What only the element picker's read adds; a note's read carries none of it. */
export interface BrowserPickRead {
  readonly componentRead?: BrowserComponentReadBudget;
  /**
   * Outside Strict a sign-in field in any frame does not refuse a pick: the
   * pick keeps nothing and its markup leaves out every field value.
   */
  readonly readsSignInPages?: boolean;
}

export interface BrowserFeedbackCapturePort {
  /** A protocol call on the page's own session, or on a child frame's when named. */
  readonly send: (
    method: string,
    parameters?: Record<string, unknown>,
    session?: string,
  ) => Promise<unknown>;
  /**
   * The debugger session of a child frame that runs in another process, as a
   * page snapshot reaches one; nothing for a frame in its parent's process or
   * one the host cannot reach. Only the element picker asks.
   */
  readonly frameSession?: (
    frameId: string,
    parentSession: string | undefined,
  ) => Promise<string | undefined>;
  /** Host-owned context/tab/document/person-input/current-authority proof. */
  readonly current: () => boolean;
  readonly admits: (url: string) => boolean;
  /** Reuse the runtime's existing all-frame credential/observation pause. */
  readonly sensitive: () => Promise<boolean>;
  readonly digest: (value: string) => string;
}

/**
 * One bounded read sequence on an already-authorized page. The caller owns the
 * finite read deadline and context lifetime; every protocol wait settles on its
 * signal even when a port ignores cancellation. A note's read stays in the top
 * frame; the element picker follows the click into child frames.
 */
export async function captureBrowserFeedbackPoint(
  port: BrowserFeedbackCapturePort,
  point: { readonly x: number; readonly y: number },
  signal: AbortSignal,
  /** Only the element picker reads markup; a note's read never carries it. */
  withMarkup = false,
  /** Only the element picker reads a component, and only beside markup. */
  componentRead?: BrowserComponentReadBudget,
): Promise<BrowserFeedbackPointObservation> {
  let refusal: Extract<BrowserFeedbackPointObservation, { status: "unavailable" }>["reason"] =
    "capture-unavailable";
  // Once the click led into a child frame, a read that fails there is that
  // frame's to explain, not the top page's (whose wording names sign-in pages).
  // Set by the read in progress only: the second read starts at the top again.
  let followedFrame = false;
  // Every isolated world a picker read made, forgotten when the pick ends.
  const keptWorlds: Array<{ readonly contextId: number; readonly session: string | undefined }> =
    [];
  const check = () => {
    if (signal.aborted || !port.current()) {
      refusal = "page-changed";
      throw new Error("Feedback capture retired.");
    }
  };
  const wait = async <T>(effect: Promise<T>): Promise<T> => {
    check();
    const result = await abortable(effect, signal);
    check();
    return result;
  };
  // A call on the page's own session names none, as a port without frames expects.
  const direct = (method: string, parameters?: Record<string, unknown>, session?: string) =>
    session === undefined ? port.send(method, parameters) : port.send(method, parameters, session);
  const send = (method: string, parameters?: Record<string, unknown>, session?: string) => {
    check();
    return wait(direct(method, parameters, session));
  };
  const pause = async () => {
    check();
    if (await wait(port.sensitive())) {
      refusal = "observation-paused";
      throw new Error("Feedback observation paused.");
    }
  };
  /**
   * The reader keeps the picked element on its isolated world's global for the
   * next protocol step. Each read makes a new world that lives as long as the
   * document, so the element is forgotten when the pick ends, however it ends:
   * a long-lived page would otherwise hold every node a pick passed through.
   */
  const forget = (contextId: number, session: string | undefined) =>
    abortable(
      direct(
        "Runtime.evaluate",
        { contextId, returnByValue: true, expression: FORGET_KEPT_ELEMENT },
        session,
      ),
      signal,
    ).catch(() => undefined);
  /**
   * The picked node's page-world object, listed with the debugger only. The
   * host evaluates nothing in the page's world: an isolated-world handle to the
   * reader's own element names the node, and `DOM.resolveNode` without an
   * execution context answers the object page scripts set fields on. Past a
   * bound, on an error, or on a malformed answer, the pick goes without it.
   */
  const readComponent = async (
    contextId: number,
    budget: BrowserComponentReadBudget,
    session: string | undefined,
  ) => {
    const objectGroup = "octant-element-component";
    try {
      const kept = record(
        await send(
          "Runtime.evaluate",
          {
            contextId,
            objectGroup,
            returnByValue: false,
            awaitPromise: false,
            expression: "globalThis.octantPickedElement",
          },
          session,
        ),
      );
      const isolated = record(kept?.result)?.objectId;
      if (typeof isolated !== "string") return undefined;
      const described = record(
        record(await send("DOM.describeNode", { objectId: isolated }, session))?.node,
      );
      if (typeof described?.backendNodeId !== "number") return undefined;
      const resolved = record(
        record(
          await send(
            "DOM.resolveNode",
            { backendNodeId: described.backendNodeId, objectGroup },
            session,
          ),
        )?.object,
      )?.objectId;
      if (typeof resolved !== "string") return undefined;
      let reads = 0;
      let step: ComponentWalkStep = beginComponentWalk(resolved);
      while (step.kind !== "done") {
        if (reads >= budget.propertyReads || step.depth > budget.depth) return undefined;
        reads += 1;
        if (step.kind === "read-creation-stack") {
          // Where V8 recorded the stack, the debugger hands it back as
          // structured frames. Listing the fiber that holds this error already
          // let the page's own stack hook format it, at most once.
          const details = record(
            record(
              await send("Runtime.getExceptionDetails", { errorObjectId: step.handle }, session),
            )?.exceptionDetails,
          );
          const frames = record(details?.stackTrace)?.callFrames;
          // An error created before the debugger recorded stacks (a desktop
          // page's, as the host attaches only for a read) has no frames; then
          // the same answer's formatted stack text is the one source left.
          const text = record(details?.exception)?.description;
          step = walkComponentCreationStack(
            step,
            Array.isArray(frames) ? frames.flatMap(pageCallFrame) : [],
            typeof text === "string" ? text : undefined,
          );
          continue;
        }
        const listed = record(
          await send(
            "Runtime.getProperties",
            {
              objectId: step.handle,
              ownProperties: true,
              accessorPropertiesOnly: false,
              generatePreview: false,
            },
            session,
          ),
        );
        if (!Array.isArray(listed?.result)) return undefined;
        step = walkComponentProperties(step, listed.result.flatMap(pageProperty));
      }
      return step.component;
    } catch {
      return undefined;
    } finally {
      // Released even when the page has moved on: the handles are this read's own.
      await abortable(direct("Runtime.releaseObjectGroup", { objectGroup }, session), signal).catch(
        () => undefined,
      );
    }
  };
  /** A frame the picker followed the click into, and the session that reaches it. */
  interface EnteredFrame {
    readonly session: string | undefined;
    readonly id: string;
    readonly loaderId: string;
    readonly url: string;
    /** A blank or `srcdoc` frame in its parent's process reads as its parent's address. */
    readonly address: string;
  }
  const childFrameUnavailable = (): never => {
    refusal = "child-frame-unavailable";
    throw new Error("Feedback child frame is unavailable.");
  };
  /**
   * The child frame a picked frame element shows, in the parent's own process
   * or through that frame's own debugger session. Any http or https frame is
   * entered, approved or not: the person points at the element themselves.
   */
  const enterFrame = async (
    frameId: string,
    parent: Pick<EnteredFrame, "session" | "address">,
  ): Promise<EnteredFrame> => {
    const local = findFrame(
      record(record(await send("Page.getFrameTree", undefined, parent.session))?.frameTree),
      frameId,
    );
    if (local !== undefined) {
      if (pickReadsAddress(local.url))
        return { session: parent.session, ...local, address: local.url };
      if (local.url === "about:blank" || local.url === "about:srcdoc")
        return { session: parent.session, ...local, address: parent.address };
      return childFrameUnavailable();
    }
    const remote =
      port.frameSession === undefined
        ? undefined
        : await wait(port.frameSession(frameId, parent.session));
    if (remote === undefined) return childFrameUnavailable();
    const root = findFrame(
      record(record(await send("Page.getFrameTree", undefined, remote))?.frameTree),
      frameId,
    );
    if (root === undefined || !pickReadsAddress(root.url)) return childFrameUnavailable();
    return { session: remote, ...root, address: root.url };
  };
  const readOnce = async (component?: BrowserComponentReadBudget) => {
    const tree = record(await send("Page.getFrameTree"));
    const frame = record(record(tree?.frameTree)?.frame);
    if (
      frame === undefined ||
      typeof frame.id !== "string" ||
      typeof frame.loaderId !== "string" ||
      typeof frame.url !== "string" ||
      !port.admits(frame.url)
    ) {
      refusal = "frame-unavailable";
      throw new Error("Feedback frame is unavailable.");
    }
    const metrics = record(await send("Page.getLayoutMetrics"));
    const viewport = record(metrics?.cssVisualViewport);
    if (
      viewport === undefined ||
      !dimension(viewport.clientWidth) ||
      !dimension(viewport.clientHeight) ||
      typeof viewport.pageX !== "number" ||
      !Number.isFinite(viewport.pageX) ||
      typeof viewport.pageY !== "number" ||
      !Number.isFinite(viewport.pageY) ||
      viewport.scale !== 1 ||
      (viewport.offsetX !== undefined && viewport.offsetX !== 0) ||
      (viewport.offsetY !== undefined && viewport.offsetY !== 0)
    ) {
      throw new Error("Feedback viewport is unavailable.");
    }
    let argument = {
      x: point.x * viewport.clientWidth,
      y: point.y * viewport.clientHeight,
      viewportWidth: viewport.clientWidth,
      viewportHeight: viewport.clientHeight,
      pageX: viewport.pageX,
      pageY: viewport.pageY,
      // Only the picker asks for markup and follows the click into a child
      // frame; only the read that lists the component keeps the element it read.
      ...(withMarkup
        ? { markup: true, frames: true, ...(component === undefined ? {} : { keep: true }) }
        : {}),
    };
    const hit = record(
      await send("DOM.getNodeForLocation", {
        x: Math.floor(argument.x),
        y: Math.floor(argument.y),
        includeUserAgentShadowDOM: false,
        ignorePointerEventsNone: false,
      }),
    );
    if (
      // A note's read never enters a child frame.
      (!withMarkup && hit?.frameId !== frame.id) ||
      typeof hit?.backendNodeId !== "number" ||
      !Number.isInteger(hit.backendNodeId) ||
      hit.backendNodeId <= 0
    ) {
      refusal = "frame-unavailable";
      throw new Error("Feedback frame is unavailable.");
    }
    let current: EnteredFrame = {
      session: undefined,
      id: frame.id,
      loaderId: frame.loaderId,
      url: frame.url,
      address: frame.url,
    };
    const entered: Array<Omit<EnteredFrame, "session" | "address">> = [];
    let title: string | undefined;
    for (;;) {
      const world = record(
        await send(
          "Page.createIsolatedWorld",
          { frameId: current.id, worldName: "octant-element-feedback", grantUniveralAccess: false },
          current.session,
        ),
      );
      if (typeof world?.executionContextId !== "number") {
        if (entered.length > 0) childFrameUnavailable();
        throw new Error("Feedback world is unavailable.");
      }
      if (withMarkup)
        keptWorlds.push({ contextId: world.executionContextId, session: current.session });
      const response = record(
        await send(
          "Runtime.evaluate",
          {
            contextId: world.executionContextId,
            returnByValue: true,
            awaitPromise: false,
            expression: `({ read: (${readBrowserFeedbackElement.toString()})(${JSON.stringify(argument)}), title: document.title.slice(0, 1024) })`,
          },
          current.session,
        ),
      );
      if (response?.exceptionDetails !== undefined)
        throw new Error("Feedback element is unavailable.");
      const result = record(record(response?.result)?.value);
      const description = record(result?.read);
      if (result === undefined || description === undefined) return undefined;
      if (entered.length === 0 && typeof result.title === "string")
        title = result.title.trim().slice(0, 1_024);
      if (description.frame !== true) {
        const element = record(description.element);
        const context = record(description.context);
        if (
          element === undefined ||
          context === undefined ||
          typeof description.cropBlocked !== "boolean"
        ) {
          throw new Error("Feedback description is invalid.");
        }
        const markupRead = record(description.markup);
        const markup =
          typeof markupRead?.html === "string" &&
          typeof markupRead.truncated === "boolean" &&
          markupRead.html.length <= MAX_BROWSER_ELEMENT_MARKUP_CHARACTERS
            ? { html: markupRead.html, truncated: markupRead.truncated }
            : undefined;
        const inFrame = entered.length > 0;
        const crop = record(description.cropBounds);
        if (
          !inFrame &&
          (crop === undefined ||
            typeof crop.x !== "number" ||
            typeof crop.y !== "number" ||
            typeof crop.width !== "number" ||
            typeof crop.height !== "number" ||
            !Number.isFinite(crop.x) ||
            !Number.isFinite(crop.y) ||
            !Number.isFinite(crop.width) ||
            !Number.isFinite(crop.height) ||
            crop.x < viewport.pageX ||
            crop.y < viewport.pageY ||
            crop.width < 0 ||
            crop.height < 0 ||
            // A zoomed page's viewport ends inside a pixel; a crop rounded outward
            // may reach the next whole one.
            crop.x + crop.width > Math.ceil(viewport.pageX + viewport.clientWidth) ||
            crop.y + crop.height > Math.ceil(viewport.pageY + viewport.clientHeight))
        )
          throw new Error("Feedback crop is invalid.");
        // Closed descendants can overflow an ordinary host's box. A native presence
        // check therefore withholds the whole optional crop, not only the host bounds.
        // A frame pick takes no crop at all.
        const opaqueShadow = inFrame || !(await hasCompleteShadowCoverage(send));
        const componentFound =
          component === undefined
            ? undefined
            : await readComponent(world.executionContextId, component, current.session);
        // The record names the viewport in whole pixels, as the host measured it.
        const decoded = decodeProductFeedbackElement({
          kind: "browser-element",
          ...element,
          context: {
            ...context,
            viewport: {
              width: Math.max(1, Math.round(viewport.clientWidth)),
              height: Math.max(1, Math.round(viewport.clientHeight)),
            },
            captureId: "0".repeat(64),
          },
        });
        if (decoded.kind !== "browser-element" || decoded.context === undefined) {
          throw new Error("Feedback description is invalid.");
        }
        const { kind: _kind, ...original } = decoded;
        const selected =
          opaqueShadow &&
          !decoded.context.omissions.includes("crop-withheld-for-uninspected-region")
            ? {
                ...original,
                context: {
                  ...decoded.context,
                  omissions: [
                    ...decoded.context.omissions,
                    "crop-withheld-for-uninspected-region" as const,
                  ],
                },
              }
            : original;
        return {
          frame: { id: frame.id, loaderId: frame.loaderId, url: frame.url },
          // Each frame on the path, rechecked by the second read.
          ...(inFrame ? { frames: entered } : {}),
          hit: hit.backendNodeId,
          viewport: {
            width: viewport.clientWidth,
            height: viewport.clientHeight,
            pageX: viewport.pageX,
            pageY: viewport.pageY,
          },
          element: selected,
          cropBlocked: description.cropBlocked || opaqueShadow,
          cropBounds:
            inFrame || crop === undefined
              ? { x: 0, y: 0, width: 0, height: 0 }
              : {
                  x: Number(crop.x),
                  y: Number(crop.y),
                  width: Number(crop.width),
                  height: Number(crop.height),
                },
          ...(markup === undefined ? {} : { markup }),
          ...(title === undefined ? {} : { title }),
          ...(inFrame ? { frameUrl: current.address } : {}),
          ...(componentFound === undefined ? {} : { component: componentFound }),
        };
      }
      // The click landed on a frame element: follow it into the frame it shows.
      followedFrame = true;
      const box = record(
        record(
          await send(
            "Runtime.evaluate",
            {
              contextId: world.executionContextId,
              returnByValue: true,
              awaitPromise: false,
              expression: `(() => { const frame = globalThis.octantPickedElement; const offset = (${browserFrameContentOffset.toString()})(frame, false); return offset === null ? null : { ...offset, width: frame.clientWidth, height: frame.clientHeight }; })()`,
            },
            current.session,
          ),
        )?.result,
      )?.value;
      const offset = record(box);
      const objectGroup = "octant-element-frame";
      let described: Record<string, unknown> | undefined;
      try {
        const kept = record(
          await send(
            "Runtime.evaluate",
            {
              contextId: world.executionContextId,
              objectGroup,
              returnByValue: false,
              awaitPromise: false,
              expression: "globalThis.octantPickedElement",
            },
            current.session,
          ),
        );
        const owner = record(kept?.result)?.objectId;
        described =
          typeof owner === "string"
            ? record(
                record(await send("DOM.describeNode", { objectId: owner }, current.session))?.node,
              )
            : undefined;
      } finally {
        // Released when the page changed mid-read too: the handle is this read's own.
        await abortable(
          direct("Runtime.releaseObjectGroup", { objectGroup }, current.session),
          signal,
        ).catch(() => undefined);
      }
      if (
        offset === undefined ||
        typeof offset.x !== "number" ||
        typeof offset.y !== "number" ||
        typeof offset.scaleX !== "number" ||
        typeof offset.scaleY !== "number" ||
        !Number.isFinite(offset.x) ||
        !Number.isFinite(offset.y) ||
        !(offset.scaleX > 0) ||
        !(offset.scaleY > 0) ||
        !dimension(offset.width) ||
        !dimension(offset.height) ||
        typeof described?.frameId !== "string"
      )
        return childFrameUnavailable();
      current = await enterFrame(described.frameId, current);
      entered.push({ id: current.id, loaderId: current.loaderId, url: current.url });
      argument = {
        ...argument,
        x: (argument.x - offset.x) / offset.scaleX,
        y: (argument.y - offset.y) / offset.scaleY,
        viewportWidth: offset.width,
        viewportHeight: offset.height,
        pageX: 0,
        pageY: 0,
      };
    }
  };
  const read = async (component?: BrowserComponentReadBudget) => {
    followedFrame = false;
    const result = await readOnce(component);
    followedFrame = false;
    return result;
  };
  try {
    check();
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0 ||
      point.x >= 1 ||
      point.y < 0 ||
      point.y >= 1
    )
      return { status: "no-element" };
    await pause();
    const before = await read();
    if (before === undefined) return { status: "no-element" };
    await pause();
    let cropDataUrl: string | undefined;
    if (!before.cropBlocked) {
      const { x, y, width, height } = before.cropBounds;
      if (width >= 1 && height >= 1) {
        const screenshot = record(
          await send("Page.captureScreenshot", {
            format: "jpeg",
            quality: 60,
            captureBeyondViewport: false,
            clip: { x, y, width, height, scale: 1 },
          }).catch(() => undefined),
        );
        if (
          typeof screenshot?.data === "string" &&
          screenshot.data.length > 0 &&
          screenshot.data.length + 23 <= MAX_PRODUCT_FEEDBACK_CROP_CHARACTERS &&
          /^[A-Za-z0-9+/]+={0,2}$/.test(screenshot.data)
        ) {
          cropDataUrl = `data:image/jpeg;base64,${screenshot.data}`;
        }
      }
    }
    await pause();
    // The component is read once, on the second read; the element it belongs
    // to must still match the first read.
    const after = await read(withMarkup ? componentRead : undefined);
    await pause();
    if (after === undefined) return { status: "unavailable", reason: "page-changed" };
    const { component, ...rereadElement } = after;
    if (JSON.stringify(before) !== JSON.stringify(rereadElement)) {
      return { status: "unavailable", reason: "page-changed" };
    }
    check();
    const context = before.element.context;
    if (context === undefined) throw new Error("Feedback context is unavailable.");
    const omissions = [...context.omissions];
    if (before.cropBlocked && !omissions.includes("crop-withheld-for-uninspected-region")) {
      omissions.push("crop-withheld-for-editable-content");
    } else if (cropDataUrl === undefined && !before.cropBlocked) omissions.push("crop-unavailable");
    const captureId = port.digest(JSON.stringify(before));
    check();
    return {
      status: "described",
      element: { ...before.element, context: { ...context, captureId, omissions } },
      ...(cropDataUrl === undefined ? {} : { cropDataUrl }),
      ...(before.markup === undefined ? {} : { markup: before.markup }),
      ...(component === undefined ? {} : { component }),
      ...(before.frameUrl === undefined
        ? {}
        : { frameUrl: redactedBrowserUrl(before.frameUrl).slice(0, 4_096) }),
      url: redactedBrowserUrl(before.frame.url).slice(0, 4_096),
      ...(before.title === undefined || before.title.length === 0 ? {} : { title: before.title }),
    };
  } catch {
    return {
      status: "unavailable",
      reason: signal.aborted
        ? "page-changed"
        : followedFrame && refusal === "capture-unavailable"
          ? "child-frame-unavailable"
          : refusal,
    };
  } finally {
    // Sent even after an abort: the protocol command leaves before the wait does.
    for (const world of keptWorlds) await forget(world.contextId, world.session);
  }
}

const FORGET_KEPT_ELEMENT = "delete globalThis.octantPickedElement";

/**
 * A command that only lets go of what a pick holds in the page: an object
 * group's handles, or the element the reader kept. A port sends it even once
 * the pick has ended or the page moved on, so nothing the pick took stays
 * referenced; it reads nothing back.
 */
export function releasesPickHold(method: string, parameters?: Record<string, unknown>): boolean {
  return (
    method === "Runtime.releaseObjectGroup" ||
    (method === "Runtime.evaluate" && parameters?.expression === FORGET_KEPT_ELEMENT)
  );
}

/** A listed own data property, as its name and a primitive value or handle. Never its description. */
function pageProperty(entry: unknown): ReadonlyArray<PageObjectProperty> {
  const listed = record(entry);
  const value = record(listed?.value);
  if (typeof listed?.name !== "string" || value === undefined) return [];
  if (
    (value.type === "string" && typeof value.value === "string") ||
    (value.type === "number" && typeof value.value === "number") ||
    (value.type === "boolean" && typeof value.value === "boolean")
  )
    return [{ name: listed.name, value: value.value }];
  if (
    (value.type === "object" || value.type === "function") &&
    value.subtype !== "null" &&
    typeof value.objectId === "string"
  )
    return [{ name: listed.name, handle: value.objectId }];
  return [];
}

/** One recorded stack frame, as its script address and 0-based position. */
function pageCallFrame(entry: unknown): ReadonlyArray<PageCallFrame> {
  const frame = record(entry);
  return typeof frame?.url === "string" &&
    typeof frame.lineNumber === "number" &&
    typeof frame.columnNumber === "number"
    ? [{ url: frame.url, lineNumber: frame.lineNumber, columnNumber: frame.columnNumber }]
    : [];
}

/** A frame of a protocol frame tree by id, at any depth. */
function findFrame(
  node: Record<string, unknown> | undefined,
  frameId: string,
): { readonly id: string; readonly loaderId: string; readonly url: string } | undefined {
  const frame = record(node?.frame);
  if (frame?.id === frameId && typeof frame.loaderId === "string" && typeof frame.url === "string")
    return { id: frameId, loaderId: frame.loaderId, url: frame.url };
  const children = node?.childFrames;
  if (!Array.isArray(children)) return undefined;
  for (const child of children) {
    const found = findFrame(record(child), frameId);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Whether the element picker reads a page or frame at this address: any http
 * or https one, approved for the context or not, because the person points at
 * the element themselves. A note keeps the context's origin check.
 */
export function pickReadsAddress(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * A viewport side in CSS pixels. A zoomed page's is fractional: a 1000-point
 * view at 150% is 666.67 CSS pixels wide.
 */
function dimension(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 16_384;
}

function abortable<T>(effect: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const interrupted = () => {
      signal.removeEventListener("abort", interrupted);
      reject(new Error("Feedback capture retired."));
    };
    if (signal.aborted) interrupted();
    else signal.addEventListener("abort", interrupted, { once: true });
    effect.then(
      (value) => {
        signal.removeEventListener("abort", interrupted);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", interrupted);
        reject(error);
      },
    );
  });
}

/** Page JavaScript cannot distinguish a closed shadow host from a plain element. */
async function hasCompleteShadowCoverage(
  send: BrowserFeedbackCapturePort["send"],
): Promise<boolean> {
  const tree = record(
    await send("DOM.getDocument", { depth: -1, pierce: true }).catch(() => undefined),
  );
  const root = record(tree?.root);
  if (root === undefined) return false;
  const pending: unknown[] = [root];
  let count = 0;
  while (pending.length > 0) {
    const node = record(pending.pop());
    if (node === undefined || typeof node.nodeName !== "string" || ++count > 20_000) return false;
    const shadows = node.shadowRoots;
    if (shadows !== undefined) {
      if (!Array.isArray(shadows)) return false;
      for (const entry of shadows) {
        const shadow = record(entry);
        if (shadow?.shadowRootType !== "open") return false;
        pending.push(shadow);
      }
    }
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) return false;
      pending.push(...node.children);
    }
  }
  return true;
}
