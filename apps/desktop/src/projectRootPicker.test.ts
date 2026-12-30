import { describe, expect, it, vi } from "vitest";
import {
  ProjectRootPickerError,
  createProjectRootPicker,
  createProjectWindowAuthority,
  revokeUncertainWindowRenderer,
  generateProjectBridgeToken,
} from "./projectRootPicker";

const serverUrl = "http://127.0.0.1:13773/";
const desktopBridgeSecret = "desktop-bootstrap-secret";
const windowId = "00000000-0000-4000-8000-000000000701";
const receiptId = "R".repeat(43);

describe("Project window authority", () => {
  it("generates distinct canonical 256-bit capabilities", () => {
    const first = generateProjectBridgeToken();
    const second = generateProjectBridgeToken();

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(first);
  });

  it("registers before exposing a capability and revokes with only the bootstrap channel", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const authority = await createProjectWindowAuthority({
      desktopBridgeSecret,
      fetch,
      randomBytes: () => new Uint8Array(32).fill(7),
      serverUrl,
      windowId,
    });

    expect(authority.capability).toBe(Buffer.alloc(32, 7).toString("base64url"));
    expect(authority.rendererIdentity).toBe(Buffer.alloc(32, 7).toString("base64url"));
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      "http://127.0.0.1:13773/api/desktop/window-authorities",
      expect.objectContaining({
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": desktopBridgeSecret,
        },
        body: JSON.stringify({
          windowId,
          capability: authority.capability,
          rendererIdentity: authority.rendererIdentity,
        }),
      }),
    );

    await authority.revoke();
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      "http://127.0.0.1:13773/api/desktop/window-authorities",
      expect.objectContaining({
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": desktopBridgeSecret,
        },
        body: JSON.stringify({ windowId }),
      }),
    );
    expect(JSON.stringify(fetch.mock.calls)).not.toContain("path");
  });

  it("registers the capability a window was built with before its host started", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const capability = "K".repeat(43);
    const authority = await createProjectWindowAuthority({
      capability,
      desktopBridgeSecret,
      fetch,
      rendererIdentity: "R".repeat(43),
      serverUrl,
      windowId,
    });

    expect(authority.capability).toBe(capability);
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:13773/api/desktop/window-authorities",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ windowId, capability, rendererIdentity: "R".repeat(43) }),
      }),
    );
  });

  it("tells the host its app is quitting on the revoke made while it quits, and only then", async () => {
    let quitting = false;
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const authority = await createProjectWindowAuthority({
      desktopBridgeSecret,
      fetch,
      serverUrl,
      windowId,
      appQuitting: () => quitting,
    });
    await authority.revoke();
    quitting = true;
    await authority.revoke();
    const bodies = fetch.mock.calls.slice(1).map(([, init]) => init.body);
    expect(bodies).toEqual([
      JSON.stringify({ windowId }),
      JSON.stringify({ windowId, desktopQuitAccepted: true }),
    ]);
  });

  it("revokes plainly when a host that predates the quit statement refuses it", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response("{}", { status: 400 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const authority = await createProjectWindowAuthority({
      desktopBridgeSecret,
      fetch,
      serverUrl,
      windowId,
      appQuitting: () => true,
    });
    await authority.revoke();
    expect(fetch.mock.calls[2]?.[1].body).toBe(JSON.stringify({ windowId }));
  });

  it("does not expose a capability when registration fails or leak credentials in the error", async () => {
    const capability = Buffer.alloc(32, 9).toString("base64url");
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ message: desktopBridgeSecret }), { status: 401 }),
      );

    await expect(
      createProjectWindowAuthority({
        desktopBridgeSecret,
        fetch,
        randomBytes: () => Buffer.from(capability, "base64url"),
        serverUrl,
        windowId,
      }),
    ).rejects.toMatchObject({
      message: "Octant could not authorize this Project window.",
    });
    await expect(
      createProjectWindowAuthority({
        desktopBridgeSecret,
        fetch,
        randomBytes: () => Buffer.from(capability, "base64url"),
        serverUrl,
        windowId,
      }),
    ).rejects.not.toThrow(desktopBridgeSecret);
  });

  it("preserves retryable host-time recovery when window registration returns 503", async () => {
    const failure = await createProjectWindowAuthority({
      desktopBridgeSecret,
      fetch: vi.fn().mockResolvedValue(
        Response.json(
          {
            category: "unavailable",
            message: "Desktop Project binding is unavailable while host time recovery is required.",
          },
          { status: 503 },
        ),
      ),
      randomBytes: () => new Uint8Array(32).fill(9),
      serverUrl,
      windowId,
    }).catch((error: unknown) => error);

    expect(failure).toMatchObject({ name: "ProjectWindowAuthorityUnavailableError" });
    expect(String(failure)).toContain("host time recovery");
    expect(String(failure)).not.toContain(desktopBridgeSecret);
  });
});

describe("createProjectRootPicker", () => {
  const ownedWindow = { isDestroyed: () => false };
  const sender = {};

  function setup(overrides: Record<string, unknown> = {}) {
    const dialog = {
      showOpenDialog: vi.fn().mockResolvedValue({ canceled: false, filePaths: ["/private/raw"] }),
    };
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({ receiptId, projectType: "work", expiresAt: 61_000 }, { status: 201 }),
      );
    const picker = createProjectRootPicker({
      brokerHeaders: () => ({ "x-octant-desktop-secret": desktopBridgeSecret }),
      dialog,
      fetch,
      resolveOwnedWindow: (candidate) => (candidate === sender ? ownedWindow : undefined),
      serverUrl,
      windowId,
      ...overrides,
    });
    return { dialog, fetch, picker };
  }

  it.each(["work", "code"] as const)(
    "tells %s to choose an accessible directory when the selected root is unavailable",
    async (projectType) => {
      const { picker } = setup({
        fetch: vi
          .fn()
          .mockResolvedValue(
            Response.json(
              { category: "unavailable", message: "The selected Project root is unavailable." },
              { status: 400 },
            ),
          ),
      });

      await expect(picker({ sender }, projectType)).rejects.toMatchObject({
        message: "Choose an accessible directory.",
      });
    },
  );

  it.each(["work", "code"] as const)(
    "tells %s to choose an accessible directory when root validation is unavailable",
    async (projectType) => {
      const { picker } = setup({
        fetch: vi
          .fn()
          .mockResolvedValue(
            Response.json(
              { category: "unavailable", message: "The selected Project root is unavailable." },
              { status: 503 },
            ),
          ),
      });

      await expect(picker({ sender }, projectType)).rejects.toMatchObject({
        message: "Choose an accessible directory.",
      });
    },
  );

  it("does not treat host-time recovery as a rejected Project root", async () => {
    const { picker } = setup({
      fetch: vi.fn().mockResolvedValue(
        Response.json(
          {
            category: "unavailable",
            message: "Desktop Project binding is unavailable while host time recovery is required.",
          },
          { status: 503 },
        ),
      ),
    });

    await expect(picker({ sender }, "code")).rejects.toMatchObject({
      message: "Octant could not validate the selected Project root.",
    });
  });

  it.each(["work", "code"] as const)(
    "accepts an owned directory as a %s Project root and returns only a frozen receipt",
    async (projectType) => {
      const fetch = vi
        .fn()
        .mockResolvedValue(
          Response.json({ receiptId, projectType, expiresAt: 61_000 }, { status: 201 }),
        );
      const { dialog, picker } = setup({ fetch });

      const result = await picker({ sender }, projectType);

      expect(dialog.showOpenDialog).toHaveBeenCalledWith(ownedWindow, {
        properties: ["openDirectory", "dontAddToRecent"],
      });
      expect(fetch).toHaveBeenCalledWith(
        "http://127.0.0.1:13773/api/desktop/project-binding-receipts",
        expect.objectContaining({
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-desktop-secret": desktopBridgeSecret,
          },
          body: JSON.stringify({ windowId, projectType, path: "/private/raw" }),
        }),
      );
      expect(result).toEqual({ kind: "selected", receiptId, displayName: "raw" });
      expect(Object.isFrozen(result)).toBe(true);
      expect(JSON.stringify(result)).not.toContain("/private/raw");
    },
  );

  it("binds each of several chosen folders on its own and names the ones the host refuses", async () => {
    const secondReceipt = "S".repeat(43);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ receiptId, projectType: "code", expiresAt: 61_000 }, { status: 201 }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { category: "unavailable", message: "The selected Project root is unavailable." },
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          { receiptId: secondReceipt, projectType: "code", expiresAt: 61_000 },
          { status: 201 },
        ),
      );
    const dialog = {
      showOpenDialog: vi.fn().mockResolvedValue({
        canceled: false,
        filePaths: ["/private/repos/api", "/private/repos/locked", "/private/repos/web"],
      }),
    };
    const { picker } = setup({ fetch, dialog });

    const result = await picker({ sender }, "code", "several");

    expect(dialog.showOpenDialog).toHaveBeenCalledWith(ownedWindow, {
      properties: ["openDirectory", "multiSelections", "dontAddToRecent"],
    });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(result).toEqual({
      kind: "selected-several",
      folders: [
        { receiptId, displayName: "api" },
        { receiptId: secondReceipt, displayName: "web" },
      ],
      unavailable: ["locked"],
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("/private");
  });

  it("refuses more folders than one sheet may bind before asking the host for any", async () => {
    const { fetch, picker } = setup({
      dialog: {
        showOpenDialog: vi.fn().mockResolvedValue({
          canceled: false,
          filePaths: Array.from({ length: 65 }, (_, index) => `/private/repos/r${index}`),
        }),
      },
    });

    await expect(picker({ sender }, "code", "several")).rejects.toMatchObject({
      message: "Choose at most 64 folders at a time.",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a selection count it does not know before any dialog opens", async () => {
    const { dialog, picker } = setup();

    await expect(picker({ sender }, "code", "all")).rejects.toMatchObject({
      message: "Octant rejected an invalid Project root request.",
    });
    expect(dialog.showOpenDialog).not.toHaveBeenCalled();
  });

  it("returns a frozen cancellation without contacting the server", async () => {
    const { fetch, picker } = setup({
      dialog: { showOpenDialog: vi.fn().mockResolvedValue({ canceled: true, filePaths: [] }) },
    });

    const result = await picker({ sender }, "code");

    expect(result).toEqual({ kind: "cancelled" });
    expect(Object.isFrozen(result)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("redacts raw path and bootstrap secret when the native dialog rejects", async () => {
    const { fetch, picker } = setup({
      dialog: {
        showOpenDialog: vi.fn().mockRejectedValue(new Error(`/private/raw ${desktopBridgeSecret}`)),
      },
    });

    const rejection = picker({ sender }, "work");
    await expect(rejection).rejects.toMatchObject({
      message: "Octant could not open the Project root picker.",
    });
    await expect(rejection).rejects.not.toThrow("/private/raw");
    await expect(rejection).rejects.not.toThrow(desktopBridgeSecret);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("requires exact HTTP 201 for a valid receipt response", async () => {
    const { picker } = setup({
      fetch: vi
        .fn()
        .mockResolvedValue(
          Response.json({ receiptId, projectType: "work", expiresAt: 61_000 }, { status: 200 }),
        ),
    });

    await expect(picker({ sender }, "work")).rejects.toMatchObject({
      message: "Octant could not validate the selected Project root.",
    });
  });

  it.each(["chat", "unknown", undefined])(
    "rejects invalid Project type %s before dialog",
    async (projectType) => {
      const { dialog, fetch, picker } = setup();

      await expect(picker({ sender }, projectType)).rejects.toBeInstanceOf(ProjectRootPickerError);
      expect(dialog.showOpenDialog).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("rejects foreign or destroyed senders before dialog", async () => {
    const foreign = setup();
    await expect(foreign.picker({ sender: {} }, "work")).rejects.toBeInstanceOf(
      ProjectRootPickerError,
    );
    expect(foreign.dialog.showOpenDialog).not.toHaveBeenCalled();

    const destroyed = setup({
      resolveOwnedWindow: () => ({ isDestroyed: () => true }),
    });
    await expect(destroyed.picker({ sender }, "code")).rejects.toBeInstanceOf(
      ProjectRootPickerError,
    );
    expect(destroyed.dialog.showOpenDialog).not.toHaveBeenCalled();
  });

  it("strictly rejects malformed or failed server responses without leaking private values", async () => {
    for (const response of [
      Response.json({ receiptId, projectType: "work", expiresAt: 61_000, path: "/private/raw" }),
      Response.json({ category: "invalid", message: "/private/raw" }, { status: 400 }),
    ]) {
      const { picker } = setup({ fetch: vi.fn().mockResolvedValue(response) });
      const rejection = picker({ sender }, "work");
      await expect(rejection).rejects.toMatchObject({
        message: "Octant could not validate the selected Project root.",
      });
      await expect(rejection).rejects.not.toThrow("/private/raw");
      await expect(rejection).rejects.not.toThrow(desktopBridgeSecret);
    }
  });
});

describe("Nightly renderer replacement", () => {
  it("retries a lost reply with the same two tokens and revokes only this generation", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValue(new Response(null, { status: 204 }));
    const expectedOrigin = "octant-worktree://" + "1".repeat(48);
    const next = await createProjectWindowAuthority({
      desktopBridgeSecret,
      fetch,
      serverUrl,
      windowId,
      renderer: { kind: "rotate", generation: 3, origin: expectedOrigin },
    });
    expect(fetch.mock.calls[0]?.[1].method).toBe("PUT");
    expect(fetch.mock.calls[1]?.[1].body).toBe(fetch.mock.calls[0]?.[1].body);
    expect(JSON.parse(fetch.mock.calls[0]?.[1].body)).toEqual({
      windowId,
      expectedGeneration: 2,
      newCapability: next.capability,
      newRendererIdentity: next.rendererIdentity,
      newExpectedOrigin: expectedOrigin,
      previewProfile: true,
    });
    await next.revoke();
    expect(JSON.parse(fetch.mock.calls[2]?.[1].body)).toEqual({ windowId, rendererGeneration: 3 });
  });

  it("restores only the restricted profile on a fresh host and never downgrades a refused rotation", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValue(new Response(null, { status: 409 }));
    const origin = "octant-worktree://" + "2".repeat(48);
    await createProjectWindowAuthority({
      desktopBridgeSecret,
      fetch,
      serverUrl,
      windowId,
      renderer: { kind: "resume", generation: 1, origin },
    });
    expect(JSON.parse(fetch.mock.calls[0]?.[1].body)).toMatchObject({
      windowId,
      rendererGeneration: 1,
      expectedOrigin: origin,
      previewProfile: true,
    });
    await expect(
      createProjectWindowAuthority({
        desktopBridgeSecret,
        fetch,
        serverUrl,
        windowId,
        renderer: { kind: "rotate", generation: 2, origin: null },
      }),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1]?.[1].body)).toMatchObject({
      newExpectedOrigin: null,
      previewProfile: false,
    });
  });
});

it("confirms an ambiguous rotation through a read-only shell request with both new proofs", async () => {
  const origin = "octant-worktree://" + "3".repeat(48);
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error("lost"))
    .mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce(new Response("{}"));
  const current = await createProjectWindowAuthority({
    desktopBridgeSecret,
    fetch,
    serverUrl,
    windowId,
    renderer: { kind: "rotate", generation: 3, origin },
  });
  expect(fetch.mock.calls[2]?.[0]).toBe(serverUrl + "api/shell/bootstrap");
  expect(fetch.mock.calls[2]?.[1]).toMatchObject({
    method: "GET",
    redirect: "error",
    headers: {
      "x-octant-window-capability": current.capability,
      "x-octant-renderer-identity": current.rendererIdentity,
      origin,
    },
  });
  expect(fetch.mock.calls[2]?.[1].headers).not.toHaveProperty("x-octant-desktop-secret");
});
it("does not replay the accepted origin or any proof to a replaced host", async () => {
  let sameHost = true;
  const fetch = vi.fn(async () => {
    sameHost = false;
    throw new Error("gone");
  });
  await expect(
    createProjectWindowAuthority({
      desktopBridgeSecret,
      fetch,
      serverUrl,
      windowId,
      sameHost: () => sameHost,
      renderer: { kind: "rotate", generation: 1, origin: null },
    }),
  ).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
});
it("never takes a failed bootstrap check as permission to load an ambiguous renderer", async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error("lost"))
    .mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  const uncertain = vi.fn();
  await expect(
    createProjectWindowAuthority({
      desktopBridgeSecret,
      fetch,
      serverUrl,
      windowId,
      uncertain,
      renderer: { kind: "rotate", generation: 2, origin: null },
    }),
  ).rejects.toThrow();
  expect(uncertain).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[2]?.[1].headers).not.toHaveProperty("origin");
});

it.each(["confirmed", "refused", "host-changed"] as const)(
  "reconciles only a proven generation on final close (%s)",
  async (outcome) => {
    let same = true;
    const fetch = vi
      .fn()
      .mockImplementationOnce(async () => {
        if (outcome === "host-changed") same = false;
        return new Response("{}", { status: outcome === "refused" ? 401 : 200 });
      })
      .mockResolvedValue(new Response(null, { status: 204 }));
    await revokeUncertainWindowRenderer(
      {
        desktopBridgeSecret,
        fetch,
        serverUrl,
        windowId,
        sameHost: () => same,
        appQuitting: () => true,
      },
      { capability: "candidate", rendererIdentity: "new", origin: null, generation: 2 },
    );
    expect(fetch.mock.calls[0]?.[1].method).toBe("GET");
    expect(fetch.mock.calls[0]?.[1].headers).not.toHaveProperty("x-octant-desktop-secret");
    expect(fetch).toHaveBeenCalledTimes(outcome === "confirmed" ? 2 : 1);
    if (outcome === "confirmed") {
      const req = fetch.mock.calls[1]?.[1];
      expect(req.method).toBe("DELETE");
      expect(JSON.parse(req.body)).toEqual({
        windowId,
        rendererGeneration: 2,
        desktopQuitAccepted: true,
      });
    }
  },
);
