// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { WaitingAsks } from "./WaitingAsks";
import { ServiceOfferCard } from "./ServiceOfferCard";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it.each(["Transcribe", "Don't transcribe"])(
  "discloses the Voice destination on the phone and sends only the confirmed choice: %s",
  async (action) => {
    const threadId = "00000000-0000-4000-8000-000000000020";
    const offerId = "00000000-0000-4000-8000-000000000021";
    const offer = {
      kind: "transcribe",
      threadKind: "thread.folder",
      scopeId: threadId,
      offerId,
      requestedAt: "2026-10-15T06:00:00.000Z",
      relativePath: "notes.wav",
      sizeBytes: 123,
      endpointName: "Studio",
      modelId: "meeting",
    };
    const answers: string[] = [];
    const authenticatedFetch: MobileRemoteTransport["authenticatedFetch"] = async (request) => {
      if (request.method === "GET")
        return Response.json({ offers: answers.length === 0 ? [offer] : [] });
      answers.push(String(request.body));
      return Response.json({ kind: "offer-answered" });
    };
    const authenticate = vi.fn().mockResolvedValueOnce("denied").mockResolvedValueOnce("confirmed");
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    try {
      await act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(ServiceOfferCard, {
              transport: { hostId: "studio", authenticatedFetch },
              authenticator: { hasDeviceCredential: async () => true, authenticate },
              threadId,
              threadKind: "thread.folder",
              inProject: true,
            }),
          }),
        ),
      );
      expect(node.textContent).toContain("notes.wav");
      expect(node.textContent).toContain("123 bytes · Sent to Studio (meeting)");
      expect(node.textContent).toContain("Don't ask again in this thread");
      const button = node.querySelector<HTMLElement>(`[aria-label="${action}"]`);
      expect(button).not.toBeNull();
      await act(async () => button?.click());
      if (action === "Transcribe") {
        expect(answers).toEqual([]);
        await act(async () => button?.click());
        expect(answers.map((s) => JSON.parse(s))).toEqual([
          { offerId, decision: "transcribe", rememberForThread: false },
        ]);
      } else {
        expect(authenticate).not.toHaveBeenCalled();
        expect(answers.map((s) => JSON.parse(s))).toEqual([{ offerId, decision: "cancel" }]);
      }
    } finally {
      act(() => root.unmount());
      node.remove();
    }
  },
);

it.each(["Narrate", "Don't narrate"])(
  "discloses the narration excerpt, path and Voice destination on the phone and gates approval: %s",
  async (action) => {
    const threadId = "00000000-0000-4000-8000-000000000020";
    const offerId = "00000000-0000-4000-8000-000000000023";
    const offer = {
      kind: "narrate",
      threadKind: "thread.folder",
      scopeId: threadId,
      offerId,
      requestedAt: "2026-10-15T06:00:00.000Z",
      excerpt: "Welcome to the release walkthrough",
      characters: 34,
      relativePath: "narration/intro.mp3",
      voice: "alloy",
      endpointName: "Studio",
      modelId: "tts-1",
      format: "mp3",
    };
    const answers: string[] = [];
    const authenticatedFetch: MobileRemoteTransport["authenticatedFetch"] = async (request) => {
      if (request.method === "GET")
        return Response.json({ offers: answers.length === 0 ? [offer] : [] });
      answers.push(String(request.body));
      return Response.json({ kind: "offer-answered" });
    };
    const authenticate = vi.fn().mockResolvedValueOnce("denied").mockResolvedValueOnce("confirmed");
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    try {
      await act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(ServiceOfferCard, {
              transport: { hostId: "studio", authenticatedFetch },
              authenticator: { hasDeviceCredential: async () => true, authenticate },
              threadId,
              threadKind: "thread.folder",
              inProject: true,
            }),
          }),
        ),
      );
      expect(node.textContent).toContain("narration/intro.mp3");
      expect(node.textContent).toContain("Welcome to the release walkthrough");
      expect(node.textContent).toContain("Voice alloy on Studio (tts-1)");
      expect(node.textContent).toContain("Don't ask again in this thread");
      const button = node.querySelector<HTMLElement>(`[aria-label="${action}"]`);
      expect(button).not.toBeNull();
      await act(async () => button?.click());
      if (action === "Narrate") {
        expect(answers).toEqual([]);
        await act(async () => button?.click());
        expect(answers.map((s) => JSON.parse(s))).toEqual([
          { offerId, decision: "narrate", rememberForThread: false },
        ]);
      } else {
        expect(authenticate).not.toHaveBeenCalled();
        expect(answers.map((s) => JSON.parse(s))).toEqual([{ offerId, decision: "cancel" }]);
      }
    } finally {
      act(() => root.unmount());
      node.remove();
    }
  },
);

it("hides Don't ask again on the phone narration card when the access level always asks", async () => {
  const threadId = "00000000-0000-4000-8000-000000000020";
  const offerId = "00000000-0000-4000-8000-000000000024";
  const offer = {
    kind: "narrate",
    threadKind: "thread.folder",
    scopeId: threadId,
    offerId,
    requestedAt: "2026-10-15T06:00:00.000Z",
    excerpt: "Ask first narration",
    characters: 19,
    relativePath: "narration/ask.mp3",
    voice: "alloy",
    endpointName: "Studio",
    modelId: "tts-1",
    format: "mp3",
    canRemember: false,
  };
  const answers: string[] = [];
  const authenticatedFetch: MobileRemoteTransport["authenticatedFetch"] = async (request) => {
    if (request.method === "GET")
      return Response.json({ offers: answers.length === 0 ? [offer] : [] });
    answers.push(String(request.body));
    return Response.json({ kind: "offer-answered" });
  };
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  try {
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ServiceOfferCard, {
            transport: { hostId: "studio", authenticatedFetch },
            authenticator: {
              hasDeviceCredential: async () => true,
              authenticate: async () => "confirmed" as const,
            },
            threadId,
            threadKind: "thread.folder",
            inProject: true,
          }),
        }),
      ),
    );
    expect(node.textContent).not.toContain("Don't ask again in this thread");
    const button = node.querySelector<HTMLElement>('[aria-label="Narrate"]');
    await act(async () => button?.click());
    expect(answers.map((s) => JSON.parse(s))).toEqual([
      { offerId, decision: "narrate", rememberForThread: false },
    ]);
  } finally {
    act(() => root.unmount());
    node.remove();
  }
});

it.each([false, true])(
  "requires confirmation on the phone, with reference images: %s",
  async (references) => {
    const threadId = "00000000-0000-4000-8000-000000000020";
    const offerId = "00000000-0000-4000-8000-000000000021";
    const profileInstanceId = "00000000-0000-4000-8000-000000000022";
    const modelId = "host-model";
    const suggested = { profileInstanceId, modelId };
    const offer = {
      kind: "generate",
      offerId,
      threadKind: "thread.text",
      scopeId: threadId,
      prompt: "A blue sailboat",
      revision: false,
      variantCount: 1,
      suggested,
      requestedAt: "2026-10-15T06:00:00.000Z",
      ...(references
        ? {
            references: [
              {
                kind: "browser-capture",
                label: "Browser screenshot of example.com",
                signedIn: true,
              },
            ],
          }
        : {}),
    };
    let answered = false;
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(
      async (request) => {
        if (request.method === "GET")
          return Response.json({
            offers: answered ? [] : [offer],
            ...(references
              ? {
                  imageProfiles: [
                    {
                      instanceId: profileInstanceId,
                      displayName: "Reference model",
                      driverKind: "openai-image",
                      modelAllowlist: [modelId],
                      defaultModel: modelId,
                    },
                  ],
                }
              : {}),
          });
        answered = true;
        return Response.json({ kind: "offer-answered" });
      },
    );
    const authenticate = vi.fn().mockResolvedValueOnce("denied").mockResolvedValueOnce("confirmed");
    const transport = { hostId: "studio", authenticatedFetch };
    const authenticator = { hasDeviceCredential: async () => true, authenticate };
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    try {
      await act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(ServiceOfferCard, {
              transport,
              authenticator,
              threadId,
              threadKind: "thread.text",
              inProject: false,
            }),
          }),
        ),
      );
      expect(authenticatedFetch.mock.calls[0]?.[0]).toMatchObject({
        method: "GET",
        path: "/api/offers",
        query: `?threadKind=thread.text&scopeId=${threadId}&referenceImages=1&transcription=1&narration=1&iconSets=1&video=1`,
      });
      if (references) {
        expect(node.textContent).toContain(
          "These images will be sent to the selected image provider:",
        );
        expect(node.textContent).toContain("Browser screenshot of example.com (signed-in page)");
        expect(node.textContent).not.toContain("Don't ask again");
      }
      const generate = node.querySelector<HTMLElement>('[aria-label="Generate"]');
      expect(generate).not.toBeNull();
      await act(async () => generate?.click());
      expect(
        authenticatedFetch.mock.calls.filter(([request]) => request.method === "POST"),
      ).toEqual([]);
      await act(async () => generate?.click());
      expect(
        authenticatedFetch.mock.calls.filter(([request]) => request.method === "POST"),
      ).toEqual([
        [
          {
            method: "POST",
            path: "/api/offers/decide",
            contentType: "application/json",
            body: JSON.stringify({
              offerId,
              decision: "generate",
              profileInstanceId,
              modelId,
              rememberForThread: false,
              ...(references ? { referenceImagesConfirmed: true } : {}),
            }),
          },
        ],
      ]);
      expect(node.textContent).not.toContain(offer.prompt);
    } finally {
      act(() => root.unmount());
      node.remove();
    }
  },
);

it("discloses a signed-in screenshot and its recipient before approving a video", async () => {
  const threadId = "00000000-0000-4000-8000-000000000020";
  const offer = {
    kind: "video-generate",
    offerId: "00000000-0000-4000-8000-000000000025",
    threadKind: "thread.folder",
    scopeId: threadId,
    prompt: "A sailboat on the water",
    images: [
      { role: "first-frame", label: "example.com", signedIn: true },
      { role: "reference", label: "public.example" },
    ],
    profileInstanceId: "00000000-0000-4000-8000-000000000022",
    profileName: "Gemini Video",
    providerName: "Google",
    model: {
      modelId: "gemini-omni-1.2-flash",
      displayName: "Gemini Omni Flash",
      durations: { kind: "range", min: 3, max: 15 },
      resolutions: ["720p"],
      aspectRatios: [{ ratio: "16:9" }],
      audio: "always",
      inputs: { firstFrame: true, lastFrame: false, maxReferenceImages: 2 },
      price: {
        kind: "per-token",
        outputTokensPerSecond: [{ resolution: "720p", tokens: 5792 }],
        outputUsdMicrosPerMillionTokens: 12_000_000,
      },
      job: { cancel: "running", removal: { kind: "delete" }, resumeWindowHours: 24 },
    },
    options: { durationSeconds: 8, resolution: "720p", aspectRatio: "16:9", audio: true },
    canRemember: false,
    requestedAt: "2026-10-15T06:00:00.000Z",
  };
  const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async () =>
    Response.json({ offers: [offer] }),
  );
  const rootNode = document.createElement("div");
  document.body.append(rootNode);
  const root = createRoot(rootNode);
  try {
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ServiceOfferCard, {
            transport: { hostId: "studio", authenticatedFetch },
            threadId,
            threadKind: "thread.folder",
            inProject: true,
          }),
        }),
      ),
    );
    expect(rootNode.textContent).toContain("example.com (signed-in page) · sent to Google");
    expect(rootNode.textContent).toContain("public.example · sent to Google");
    expect(rootNode.querySelector('[aria-label="Generate"]')).not.toBeNull();
    expect(authenticatedFetch.mock.calls.map(([request]) => request.method)).toEqual(["GET"]);
  } finally {
    act(() => root.unmount());
    rootNode.remove();
  }
});

const waitingThreadId = "00000000-0000-4000-8000-000000000020";
const waitingOffer = {
  kind: "narrate",
  threadKind: "thread.folder",
  scopeId: waitingThreadId,
  offerId: "00000000-0000-4000-8000-000000000023",
  requestedAt: "2026-10-15T06:00:00.000Z",
  excerpt: "Welcome to the release walkthrough",
  characters: 34,
  relativePath: "narration/intro.mp3",
  voice: "alloy",
  endpointName: "Studio",
  modelId: "tts-1",
  format: "mp3",
};

async function renderOffers(
  offers: ReadonlyArray<unknown>,
  check: (node: HTMLElement, answers: ReadonlyArray<string>) => Promise<void> | void,
) {
  const answers: string[] = [];
  const authenticatedFetch: MobileRemoteTransport["authenticatedFetch"] = async (request) => {
    if (request.method === "GET") return Response.json({ offers });
    answers.push(String(request.body));
    return Response.json({ kind: "offer-answered" });
  };
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  try {
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(WaitingAsks, {
            children: createElement(ServiceOfferCard, {
              transport: { hostId: "studio", authenticatedFetch },
              authenticator: {
                hasDeviceCredential: async () => true,
                authenticate: async () => "confirmed" as const,
              },
              threadId: waitingThreadId,
              threadKind: "thread.folder",
              inProject: true,
            }),
          }),
        }),
      ),
    );
    await check(node, answers);
  } finally {
    act(() => root.unmount());
    node.remove();
  }
}

it.each([
  ["a field this build does not know", { ...waitingOffer, sendsTo: "somewhere-new" }],
  ["a kind this build does not know", { ...waitingOffer, kind: "hologram" }],
  ["a payload out of range", { ...waitingOffer, characters: -1 }],
])("shows no card and takes no answer on the phone for an offer with %s", async (_, offer) => {
  await renderOffers([offer], (node, answers) => {
    expect(node.textContent).toBe("");
    expect(node.querySelector('[data-testid="mobile-service-offer"]')).toBeNull();
    expect(answers).toEqual([]);
  });
});

it("shows and answers the next waiting offer when the phone refuses the first", async () => {
  const next = { ...waitingOffer, offerId: "00000000-0000-4000-8000-000000000024" };
  await renderOffers(
    [{ ...waitingOffer, sendsTo: "somewhere-new" }, { ...waitingOffer, kind: "hologram" }, next],
    async (node, answers) => {
      expect(node.textContent).toContain("Narrate this text to an audio file?");
      const decline = node.querySelector<HTMLElement>('[aria-label="Don\'t narrate"]');
      await act(async () => decline?.click());
      expect(answers.map((answer) => JSON.parse(answer))).toEqual([
        { offerId: next.offerId, decision: "cancel" },
      ]);
    },
  );
});

it("advances to the next request even when the offer list still includes a settled one", async () => {
  const next = {
    ...waitingOffer,
    offerId: "00000000-0000-4000-8000-000000000024",
    excerpt: "Follow-up",
  };
  await renderOffers([waitingOffer, next], async (node, answers) => {
    expect(node.querySelector('[aria-label="1 of 2 waiting on you"]')).not.toBeNull();
    const decline = node.querySelector<HTMLElement>(`[aria-label="Don't narrate"]`);
    await act(async () => decline?.click());
    expect(answers).toHaveLength(1);
    expect(node.querySelector('[data-testid="mobile-thread-ask-aside"]')).toBeNull();
    expect(node.querySelector('[data-testid="mobile-thread-asks-pager"]')).toBeNull();
    expect(node.textContent).toContain("Follow-up");
  });
});
