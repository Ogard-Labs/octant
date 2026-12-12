import { describe, expect, it } from "vitest";
import { decodeBrowserObservation, MAX_BROWSER_RECORDING_BYTES } from "./browserAutomation";
import {
  decodeBrowserCapture,
  decodeBrowserCaptureImage,
  decodeBrowserCapturesResponse,
  decodeBrowserStep,
  decodeBrowserStepsResponse,
  MAX_BROWSER_CAPTURE_BYTES,
  MAX_BROWSER_STEPS_PER_THREAD,
  MAX_BROWSER_CAPTURES_PER_THREAD,
} from "./browserCapture";

const capture = {
  captureId: "b0000000-0000-4000-8000-000000000001",
  threadId: "b0000000-0000-4000-8000-000000000002",
  origin: "https://example.com",
  url: "https://example.com/pricing",
  title: "Pricing",
  hash: "a".repeat(64),
  size: 2_048,
  mime: "image/png",
  capturedAt: "2026-10-12T09:00:00.000Z",
};

describe("BrowserCapture", () => {
  it("names the picture by digest and carries no bytes", () => {
    expect(decodeBrowserCapture(capture).hash).toBe("a".repeat(64));
    expect(() =>
      decodeBrowserCapture({ ...capture, dataUrl: "data:image/png;base64,AAAA" }),
    ).toThrow();
    expect(() => decodeBrowserCapture({ ...capture, bytes: "AAAA" })).toThrow();
  });

  it("refuses a capture larger than the screenshot envelope", () => {
    expect(() =>
      decodeBrowserCapture({ ...capture, size: MAX_BROWSER_CAPTURE_BYTES + 1 }),
    ).toThrow();
    expect(decodeBrowserCapture({ ...capture, size: MAX_BROWSER_CAPTURE_BYTES }).size).toBe(
      MAX_BROWSER_CAPTURE_BYTES,
    );
  });

  it("accepts a video only as a recording, and still reads an older animated PNG", () => {
    const recording = { frames: 24, durationMs: 6_000 };
    const video = { ...capture, mime: "video/webm", size: MAX_BROWSER_RECORDING_BYTES, recording };
    expect(decodeBrowserCapture(video).mime).toBe("video/webm");
    expect(
      decodeBrowserCapture({ ...capture, size: MAX_BROWSER_RECORDING_BYTES, recording }).recording,
    ).toEqual(recording);
    expect(() =>
      decodeBrowserCapture({ ...video, size: MAX_BROWSER_RECORDING_BYTES + 1 }),
    ).toThrow();
    // A screenshot is never a video, and a recording is never a still type.
    expect(() => decodeBrowserCapture({ ...capture, mime: "video/webm" })).toThrow();
    expect(() => decodeBrowserCapture({ ...capture, mime: "image/jpeg", recording })).toThrow();
  });

  it("keeps a recording's length and frame count without an upper bound", () => {
    const recording = { frames: 100_000, durationMs: 3_600_000 };
    expect(
      decodeBrowserCapture({ ...capture, mime: "video/webm", size: 50_000, recording }).recording,
    ).toEqual(recording);
    expect(() =>
      decodeBrowserCapture({
        ...capture,
        mime: "video/webm",
        recording: { frames: 0, durationMs: 1 },
      }),
    ).toThrow();
  });

  it("refuses more captures than a thread keeps in one listing", () => {
    const many = Array.from({ length: MAX_BROWSER_CAPTURES_PER_THREAD + 1 }, () => capture);
    expect(() => decodeBrowserCapturesResponse({ captures: many })).toThrow();
  });

  it("serves the capture only as an image or a WebM video data URL", () => {
    expect(
      decodeBrowserCaptureImage({
        captureId: capture.captureId,
        dataUrl: "data:image/png;base64,AAAA",
      }).captureId,
    ).toBe(capture.captureId);
    expect(
      decodeBrowserCaptureImage({
        captureId: capture.captureId,
        dataUrl: "data:video/webm;base64,AAAA",
      }).captureId,
    ).toBe(capture.captureId);
    expect(() =>
      decodeBrowserCaptureImage({
        captureId: capture.captureId,
        dataUrl: "data:text/html;base64,AAAA",
      }),
    ).toThrow();
  });
});

describe("BrowserObservation capture outcome", () => {
  const observation = {
    contextId: "b0000000-0000-4000-8000-000000000003",
    actionId: "b0000000-0000-4000-8000-000000000004",
    correlationId: "b0000000-0000-4000-8000-000000000005",
    authority: {
      hostId: "4f70656e-4f72-4269-9474-4c6f63616c31",
      providerInstanceId: "b0000000-0000-4000-8000-000000000006",
      extension: { kind: "core" },
      mode: "chat",
    },
    observedAt: "2026-10-12T09:00:00.000Z",
    stale: false,
  };

  it("says whether a screenshot was kept and why it was not", () => {
    expect(
      decodeBrowserObservation({
        ...observation,
        capture: { status: "kept", captureId: capture.captureId },
      }).capture,
    ).toEqual({ status: "kept", captureId: capture.captureId });
    expect(
      decodeBrowserObservation({
        ...observation,
        capture: { status: "not-kept", reason: "too-large" },
      }).capture,
    ).toEqual({ status: "not-kept", reason: "too-large" });
    expect(() =>
      decodeBrowserObservation({
        ...observation,
        capture: { status: "not-kept", reason: "disk on fire" },
      }),
    ).toThrow();
  });
});

describe("BrowserStep", () => {
  const step = {
    stepId: "b0000000-0000-4000-8000-000000000010",
    threadId: capture.threadId,
    operation: "click",
    element: { role: "button", name: "Save" },
    origin: "https://example.com",
    path: "/settings",
    changed: "The page's text changed.",
    recordedAt: "2026-10-12T09:00:00.000Z",
  };

  it("records the operation, the element, the page, and the one-line result", () => {
    expect(decodeBrowserStep(step).element).toEqual({ role: "button", name: "Save" });
    expect(decodeBrowserStep({ ...step, failure: "stale", changed: undefined }).failure).toBe(
      "stale",
    );
  });

  it("has no place for what was typed, a field's value, or a page's text", () => {
    for (const extra of [{ text: "hunter2" }, { value: "x" }, { url: "https://a.test/?q=1" }]) {
      expect(() => decodeBrowserStep({ ...step, ...extra })).toThrow();
    }
    expect(() =>
      decodeBrowserStep({ ...step, element: { role: "textbox", name: "Email", value: "a@b.c" } }),
    ).toThrow();
  });

  it("refuses more steps than a thread keeps in one listing", () => {
    const many = Array.from({ length: MAX_BROWSER_STEPS_PER_THREAD + 1 }, () => step);
    expect(() => decodeBrowserStepsResponse({ steps: many })).toThrow();
    expect(decodeBrowserStepsResponse({ steps: many.slice(1) }).steps).toHaveLength(
      MAX_BROWSER_STEPS_PER_THREAD,
    );
  });
});
