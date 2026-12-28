import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { localHostDisplayName } from "@octant/client-runtime";
import type { HostDataMap } from "@octant/contracts/host-data-map";
import { HostDataMapView } from "./HostDataMap";

const populated: HostDataMap = {
  host: {
    hostId: "host-1",
    displayName: localHostDisplayName(),
    kind: "desktop",
    serviceMode: "desktop",
    journal: {
      kind: "known",
      path: "/Users/ada/Library/Application Support/Octant/octant.sqlite3",
    },
    projections: {
      kind: "known",
      path: "/Users/ada/Library/Application Support/Octant/octant.sqlite3",
    },
    artifacts: [
      {
        name: "Apple toolchain artifacts",
        location: {
          kind: "known",
          path: "/Users/ada/Library/Application Support/Octant/artifacts",
        },
      },
    ],
    caches: [
      {
        name: "Local provider usage history",
        location: {
          kind: "known",
          path: "/Users/ada/Library/Application Support/Octant/local-usage-cache.sqlite3",
        },
      },
      {
        name: "Chat scratch",
        location: { kind: "known", path: "/Users/ada/Library/Application Support/Octant/scratch" },
      },
    ],
    credentials: {
      kind: "known",
      backend: "keychain",
      entries: [
        { service: "app.octant.provider-credentials" },
        { service: "app.octant.host-identity.v1" },
      ],
    },
    outbound: [
      {
        kind: "known",
        category: "provider-calls",
        leavesMachine: true,
        purpose: "Requests you send to a configured provider leave this machine.",
      },
      {
        kind: "known",
        category: "update-checks",
        leavesMachine: true,
        purpose: "Signed update checks send version, platform, and architecture.",
      },
      {
        kind: "known",
        category: "marketplace-fetches",
        leavesMachine: true,
        purpose: "Provider version checks and package downloads contact registries or publishers.",
      },
    ],
  },
  projects: {
    kind: "known",
    projects: [
      {
        projectId: "11111111-1111-4111-8111-111111111111" as never,
        name: "Notes",
        type: "chat",
        journal: {
          kind: "known",
          path: "/Users/ada/Library/Application Support/Octant/octant.sqlite3",
        },
        projections: {
          kind: "known",
          path: "/Users/ada/Library/Application Support/Octant/octant.sqlite3",
        },
        artifacts: [
          {
            name: "Artifacts and saved library files",
            location: {
              kind: "known",
              path: "/Users/ada/Library/Application Support/Octant/octant.sqlite3",
            },
          },
        ],
        caches: [{ name: "Thread attachments and scratch", location: { kind: "unknown" } }],
        credentials: {
          kind: "known",
          backend: "keychain",
          entries: [{ service: "app.octant.provider-credentials" }],
        },
      },
    ],
  },
  related: [
    { kind: "thread-retention", settings: { section: "data", setting: "thread-retention" } },
    {
      kind: "thread-export",
      guidance:
        "Export everything this host holds from Data & storage. This map does not export or purge.",
    },
  ],
};

describe("HostDataMapView", () => {
  it("renders a populated host and Project map", () => {
    render(<HostDataMapView report={populated} />);

    expect(screen.getByText("Data map")).toBeInTheDocument();
    // Reference material starts folded; each closed line says what it holds.
    expect(screen.getByText("Local provider usage history")).not.toBeVisible();
    fireEvent.click(screen.getByText("Octant's own files"));
    expect(screen.getByText("Local provider usage history")).toBeVisible();
    // A path reads from the data folder down, whole in its tooltip, and a long
    // one may break only after a slash: each name keeps its slash as one unit.
    const place = screen.getByTitle(
      "/Users/ada/Library/Application Support/Octant/local-usage-cache.sqlite3",
    );
    expect(place.textContent).toBe("Octant/local-usage-cache.sqlite3");
    expect(
      [...place.querySelectorAll(".host-data-map__segment")].map((part) => part.textContent),
    ).toEqual(["Octant/", "local-usage-cache.sqlite3"]);
    expect(screen.getByText(localHostDisplayName())).toBeInTheDocument();
    expect(screen.getByText("Desktop app")).toBeInTheDocument();
    expect(
      screen
        .getAllByTitle("/Users/ada/Library/Application Support/Octant/octant.sqlite3")
        .map((shown) => shown.textContent),
    ).toContain("Octant/octant.sqlite3");
    expect(screen.getAllByText(/app\.octant\.provider-credentials/).length).toBeGreaterThan(0);
    expect(screen.getByText("Notes")).toBeInTheDocument();
    expect(screen.getByText("Provider calls")).toBeInTheDocument();
    // The map sits on Diagnostics; purging and exporting stay on Data & storage.
    expect(screen.queryByRole("link", { name: "Thread retention and purge" })).toBeNull();
    expect(screen.queryByRole("button", { name: /purge/i })).not.toBeInTheDocument();
  });

  it("names where history lives once, counts credentials, and keeps Projects in one fold", () => {
    render(<HostDataMapView report={populated} />);
    fireEvent.click(screen.getByText("Octant's own files"));
    fireEvent.click(screen.getByText("Projects"));

    // One file for history and the workspace is listed once, in plain words.
    expect(screen.queryByText("Journal")).not.toBeInTheDocument();
    expect(screen.queryByText("Projections")).not.toBeInTheDocument();
    expect(screen.queryByText("Current state")).not.toBeInTheDocument();
    expect(screen.getAllByText("History").length).toBe(2);
    // The Keychain names wait behind a count.
    expect(screen.getByText("Keychain · 2 items")).toBeVisible();
    expect(screen.getByText("app.octant.host-identity.v1")).not.toBeVisible();
    // The map is one group among the details for support, with no heading of
    // its own; a Project is a part of the Projects fold.
    expect(screen.getByRole("group", { name: "Data map" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(screen.getByText("1 Project")).toBeVisible();
    expect(screen.getByRole("region", { name: "Notes" })).toBeInTheDocument();
  });

  it("lists the workspace beside history when the host keeps it in its own file", () => {
    render(
      <HostDataMapView
        report={{
          ...populated,
          host: {
            ...populated.host,
            projections: { kind: "known", path: "/Users/ada/Octant/workspace.sqlite3" },
          },
        }}
      />,
    );

    expect(screen.getByText("Current state")).toBeInTheDocument();
    expect(screen.getByTitle("/Users/ada/Octant/workspace.sqlite3").textContent).toBe(
      "/Users/ada/Octant/workspace.sqlite3",
    );
  });

  it("renders unknown rather than guessing missing categories", () => {
    const unknown: HostDataMap = {
      host: {
        hostId: "host-1",
        displayName: localHostDisplayName(),
        kind: "headless",
        serviceMode: "service",
        journal: { kind: "unknown" },
        projections: { kind: "unknown" },
        artifacts: [{ name: "Apple toolchain artifacts", location: { kind: "unknown" } }],
        caches: [{ name: "Chat scratch", location: { kind: "unknown" } }],
        credentials: { kind: "unknown" },
        outbound: [{ kind: "unknown", category: "update-checks" }],
      },
      projects: { kind: "unknown" },
      related: [],
    };
    render(<HostDataMapView report={unknown} />);

    expect(screen.getAllByText("unknown").length).toBeGreaterThan(0);
    expect(screen.queryByText(/\/Users\//)).not.toBeInTheDocument();
    expect(screen.queryByText("This Mac")).not.toBeInTheDocument();
  });

  it("names a headless host as headless and does not offer desktop-only guesses", () => {
    const headless: HostDataMap = {
      host: {
        hostId: "host-1",
        displayName: localHostDisplayName(),
        kind: "headless",
        serviceMode: "web",
        journal: { kind: "known", path: "/var/lib/octant/octant.sqlite3" },
        projections: { kind: "known", path: "/var/lib/octant/octant.sqlite3" },
        artifacts: [],
        caches: [],
        credentials: { kind: "unknown" },
        outbound: [
          {
            kind: "known",
            category: "update-checks",
            leavesMachine: false,
            purpose: "This headless host does not check for desktop app updates.",
          },
        ],
      },
      projects: { kind: "known", projects: [] },
      related: [],
    };
    render(<HostDataMapView report={headless} />);

    expect(screen.getByText("Headless computer")).toBeInTheDocument();
    expect(screen.getByText(localHostDisplayName())).toBeInTheDocument();
    expect(screen.getByText(/Does not leave this computer/)).toBeInTheDocument();
    expect(screen.getByText("No Projects on this computer.")).toBeInTheDocument();
    expect(screen.queryByText("Keychain")).not.toBeInTheDocument();
  });
});
