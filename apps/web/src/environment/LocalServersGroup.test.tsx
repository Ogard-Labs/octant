import type {
  LocalServerListener,
  LocalServerListenerId,
  LocalServerSnapshot,
} from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LocalServersGroup } from "./LocalServersGroup";

const threadId = "00000000-0000-4000-8000-000000000901";
const projectId = "00000000-0000-4000-8000-000000000902";

function listener(overrides: Partial<LocalServerListener> = {}): LocalServerListener {
  return {
    listenerId: "lsn_0123456789abcdef0123456789abcdef" as LocalServerListenerId,
    port: 5173,
    url: "http://127.0.0.1:5173/",
    processName: "node",
    framework: "vite",
    workingDirectory: "/Users/example/code/octant",
    workspaceLabel: "octant",
    attribution: "current-checkout",
    startSource: "octant",
    bindScope: "loopback",
    health: "listening",
    openAvailable: true,
    stop: { status: "available", confirmationRequired: false },
    ...overrides,
  } as LocalServerListener;
}

function snapshot(
  currentCheckout: ReadonlyArray<LocalServerListener>,
  other: ReadonlyArray<LocalServerListener> = [],
): LocalServerSnapshot {
  return {
    threadId,
    projectId,
    currentCheckout,
    other,
    observedAt: "2026-08-14T08:00:00.000Z",
  } as unknown as LocalServerSnapshot;
}

function controller(overrides: Record<string, unknown> = {}) {
  return {
    status: "ready" as const,
    snapshot: snapshot([listener()]),
    errorMessage: undefined,
    failure: undefined,
    busyListenerId: undefined,
    open: vi.fn(async () => undefined),
    stop: vi.fn(async () => true),
    ...overrides,
  } as never;
}

describe("LocalServersGroup", () => {
  it("keeps servers elsewhere behind one row while this checkout's stand in the list", async () => {
    const user = userEvent.setup();
    const leftover = listener({
      listenerId: "lsn_ffffffffffffffffffffffffffffffff" as LocalServerListenerId,
      attribution: "other",
      startSource: "vscode",
      framework: undefined,
      port: 3000 as LocalServerListener["port"],
      url: "http://127.0.0.1:3000/" as LocalServerListener["url"],
    });
    render(
      <LocalServersGroup
        controller={controller({ snapshot: snapshot([listener()], [leftover]) })}
      />,
    );

    // Each server is a row by its address, with what it is under it.
    expect(screen.getByText("127.0.0.1:5173")).toBeVisible();
    expect(screen.getByText("Vite · node")).toBeVisible();
    expect(screen.queryByText("127.0.0.1:3000")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "More actions for node on port 3000" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Other servers 1" }));
    const leftoverMore = screen.getByRole("button", {
      name: "More actions for node on port 3000",
    });
    await user.click(leftoverMore);
    expect(await screen.findByText("Started by VS Code")).toBeVisible();
  });

  it("folds this checkout's servers past four and keeps the keyboard on the fold", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 6 }, (_, index) =>
      listener({
        listenerId: `lsn_${String(index).repeat(32)}` as LocalServerListenerId,
        port: (5173 + index) as LocalServerListener["port"],
        url: `http://127.0.0.1:${String(5173 + index)}/` as LocalServerListener["url"],
      }),
    );
    render(<LocalServersGroup controller={controller({ snapshot: snapshot(many) })} />);
    expect(screen.getAllByRole("button", { name: /^More actions for/ })).toHaveLength(4);
    const more = screen.getByRole("button", { name: "Show 2 more servers" });
    more.focus();
    await user.keyboard("{Enter}");
    expect(screen.getAllByRole("button", { name: /^More actions for/ })).toHaveLength(6);
    expect(more).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getAllByRole("button", { name: /^More actions for/ })).toHaveLength(4);
  });

  it("groups duplicate loopback listeners for one process and port", () => {
    const ipv6 = listener({
      listenerId: "lsn_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as LocalServerListenerId,
      url: "http://[::1]:5173/" as LocalServerListener["url"],
    });
    render(
      <LocalServersGroup controller={controller({ snapshot: snapshot([listener(), ipv6]) })} />,
    );
    expect(screen.getAllByText("127.0.0.1:5173")).toHaveLength(1);
    expect(screen.getByText("node · vite, listening, 2 addresses")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /More actions for/ })).toHaveLength(1);
  });

  it("states a server's health in words, on the row and in its description", () => {
    render(
      <LocalServersGroup
        controller={controller({
          snapshot: snapshot([listener({ health: "unresponsive", openAvailable: false })]),
        })}
      />,
    );
    expect(screen.getByText("Vite · node · Not responding")).toBeVisible();
    expect(screen.getByText("127.0.0.1:5173").closest("p")).toHaveAccessibleDescription(
      "node · vite, alive, but not responding",
    );
    expect(screen.queryByRole("button", { name: /Open/ })).toBeNull();
  });

  it("says so when the host never determined a listener's health", () => {
    render(
      <LocalServersGroup
        controller={controller({
          snapshot: snapshot([listener({ health: "unknown", openAvailable: false })]),
        })}
      />,
    );
    expect(screen.getByText("Vite · node · Not checked")).toBeVisible();
    expect(screen.getByText("127.0.0.1:5173").closest("p")).toHaveAccessibleDescription(
      "node · vite, Octant could not check this server",
    );
    // Never the wedged label: the host never established that this listener
    // holds its port without answering.
    expect(screen.queryByText(/Not responding/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Open/ })).toBeNull();
  });

  it("distinguishes loopback from LAN bind scope", async () => {
    const user = userEvent.setup();
    render(
      <LocalServersGroup
        controller={controller({ snapshot: snapshot([listener({ bindScope: "lan" })]) })}
      />,
    );
    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    expect(await screen.findByText("Reachable on your network")).toBeVisible();
  });

  it("opens exactly one origin in a new Browser tab", async () => {
    const target = {
      url: "http://127.0.0.1:5173/",
      allowedOrigin: "http://127.0.0.1:5173",
      acceptsLocalCertificate: false,
    };
    const open = vi.fn(async () => target);
    const onOpenTarget = vi.fn();
    render(<LocalServersGroup controller={controller({ open })} onOpenTarget={onOpenTarget} />);

    screen.getByRole("button", { name: /Open http:\/\/127\.0\.0\.1:5173\// }).click();

    await waitFor(() => expect(onOpenTarget).toHaveBeenCalledWith(target));
  });

  it("copies the normalized local URL from the accessible menu and confirms the copy in words", async () => {
    const user = userEvent.setup();
    const onCopyUrl = vi.fn(async () => undefined);
    render(<LocalServersGroup controller={controller()} onCopyUrl={onCopyUrl} />);
    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Copy http/ }));
    expect(onCopyUrl).toHaveBeenCalledWith("http://127.0.0.1:5173/");
    expect(await screen.findByText("Copied")).toBeVisible();
  });

  it("states a copy failure instead of failing silently", async () => {
    const user = userEvent.setup();
    const onCopyUrl = vi.fn(async () => {
      throw new Error("clipboard unavailable");
    });
    render(<LocalServersGroup controller={controller()} onCopyUrl={onCopyUrl} />);
    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Copy http/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Octant could not copy the URL.");
  });

  it("states an open failure when the host cannot create the Browser tab", async () => {
    const target = {
      url: "http://127.0.0.1:5173/",
      allowedOrigin: "http://127.0.0.1:5173",
      acceptsLocalCertificate: false,
    };
    const onOpenTarget = vi.fn(async () => {
      throw new Error("browser runtime unavailable");
    });
    render(
      <LocalServersGroup
        controller={controller({ open: vi.fn(async () => target) })}
        onOpenTarget={onOpenTarget}
      />,
    );
    screen.getByRole("button", { name: /Open http/ }).click();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Octant could not open a Browser tab for this server.",
    );
  });

  it("keeps Open visible for a usable listener and hides Copy until the menu opens", async () => {
    const user = userEvent.setup();
    render(
      <LocalServersGroup controller={controller()} onCopyUrl={vi.fn()} onOpenTarget={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: /Open http/ })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: /Copy http/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    expect(await screen.findByRole("menuitem", { name: /Copy http/ })).toBeVisible();
  });

  it("hides Open and Copy entirely when the host supplies no way to perform them", async () => {
    const user = userEvent.setup();
    render(<LocalServersGroup controller={controller()} />);
    expect(screen.getByText("127.0.0.1:5173")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Open http/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    expect(screen.queryByRole("menuitem", { name: /Copy http/ })).toBeNull();
  });

  it("stops an Octant-owned server without a confirmation step", async () => {
    const user = userEvent.setup();
    const stop = vi.fn(async () => true);
    render(<LocalServersGroup controller={controller({ stop })} />);
    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Stop node on port 5173" }));
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("confirms a leftover stop by naming process, cwd, and port", async () => {
    const user = userEvent.setup();
    const stop = vi.fn(async () => true);
    const row = listener({
      startSource: "vscode",
      stop: { status: "available", confirmationRequired: true },
      workingDirectory: "/Users/example/code/other-app",
    });
    render(<LocalServersGroup controller={controller({ snapshot: snapshot([row]), stop })} />);

    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Stop node on port 5173" }));
    const dialog = await screen.findByRole("dialog", { name: "Stop node on port 5173?" });
    expect(dialog).toHaveTextContent("node");
    expect(dialog).toHaveTextContent("5173");
    expect(dialog).toHaveTextContent("/Users/example/code/other-app");
    expect(stop).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Stop server" }));
    await waitFor(() =>
      expect(stop).toHaveBeenCalledWith(row.listenerId, {
        acknowledgedProcessName: "node",
        acknowledgedPort: 5173,
        acknowledgedWorkingDirectory: "/Users/example/code/other-app",
      }),
    );
  });

  it("never offers a fake Stop for an unmanaged process", async () => {
    const user = userEvent.setup();
    render(
      <LocalServersGroup
        controller={controller({
          snapshot: snapshot([
            listener({
              startSource: "unknown",
              stop: {
                status: "unavailable",
                reason: "Octant does not own this process and will not stop it.",
              },
            }),
          ]),
        })}
      />,
    );
    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    expect(await screen.findByText("Start source unknown")).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: /^Stop/ })).toBeNull();
    expect(
      screen.getByText("Octant does not own this process and will not stop it."),
    ).toBeVisible();
  });

  it("shows the host's reason instead of a Stop control when Stop is withheld", async () => {
    const user = userEvent.setup();
    render(
      <LocalServersGroup
        controller={controller({
          snapshot: snapshot([
            listener({
              stop: {
                status: "unavailable",
                reason:
                  "A thread with Plan access can list and open local servers but never stops them.",
              },
            }),
          ]),
        })}
      />,
    );
    await user.click(screen.getByRole("button", { name: /More actions for/ }));
    expect(await screen.findByText("Started by Octant")).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: /^Stop/ })).toBeNull();
    expect(
      screen.getByText(
        "A thread with Plan access can list and open local servers but never stops them.",
      ),
    ).toBeVisible();
  });

  it("draws nothing while no server runs", () => {
    const { container } = render(
      <LocalServersGroup controller={controller({ snapshot: snapshot([]) })} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("says discovery failed rather than that nothing is running", () => {
    render(
      <LocalServersGroup
        controller={controller({
          status: "error",
          snapshot: undefined,
          errorMessage: "Octant could not check this computer for local servers.",
        })}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Octant could not check this computer for local servers.",
    );
  });

  it("surfaces a typed host refusal in words", () => {
    render(
      <LocalServersGroup
        controller={controller({
          failure: {
            category: "local-host-required",
            message: "Stopping a leftover server must happen on the host.",
          },
        })}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Stopping a leftover server must happen on the host.",
    );
  });
});
