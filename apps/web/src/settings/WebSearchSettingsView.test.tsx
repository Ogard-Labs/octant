import type {
  SetWebSearchKeyRequest,
  SetWebSearchSettingsRequest,
  WebSearchSettingsView as WebSearchSettingsViewValue,
} from "@octant/contracts/web-search";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { WebSearchSettingsView } from "./WebSearchSettingsView";

const searxId = "00000000-0000-4000-8000-0000000000b1";
const braveId = "00000000-0000-4000-8000-0000000000b2";
const newId = "00000000-0000-4000-8000-0000000000b3";

function saved(overrides: Partial<WebSearchSettingsViewValue> = {}): WebSearchSettingsViewValue {
  return {
    source: "saved",
    settings: {
      policy: "eu-only",
      backends: [
        {
          id: searxId as never,
          kind: "searxng",
          address: "https://search.example/",
          enabled: true,
          statesZdr: false,
          statesEuProcessing: true,
        },
        {
          id: braveId as never,
          kind: "brave",
          credentialRef: "00000000-0000-4000-8000-0000000000c2",
          enabled: true,
          statesZdr: true,
          statesEuProcessing: false,
        },
      ],
    },
    states: [
      { id: searxId as never, state: { kind: "ready" } },
      {
        id: braveId as never,
        state: { kind: "not-eligible", reason: "eu-processing-not-stated" },
      },
    ],
    ...overrides,
  };
}

function client(view: WebSearchSettingsViewValue = saved()) {
  return {
    readWebSearch: vi.fn(async () => view),
    setWebSearch: vi.fn(async (request: SetWebSearchSettingsRequest) => ({
      kind: "saved" as const,
      view: { ...view, settings: request.settings, states: [] },
    })),
    setWebSearchKey: vi.fn(async (_request: SetWebSearchKeyRequest) => ({
      kind: "saved" as const,
      view,
    })),
  };
}

describe("Web search on Settings › Integrations", () => {
  it("shows the policy and each backend's state as the host reports it, in the person's order", async () => {
    render(<WebSearchSettingsView client={client()} />);
    expect(await screen.findByRole("combobox", { name: "Data policy" })).toHaveTextContent(
      "EU only",
    );
    const searx = screen.getByRole("group", { name: "1. SearXNG setting" });
    expect(searx).toHaveTextContent("Ready");
    const brave = screen.getByRole("group", { name: "2. Brave Search setting" });
    expect(brave).toHaveTextContent("Held back until you state it processes in the EU or UK");
    // EU only covers these services alone; a provider's own search is not withheld.
    expect(screen.getByText(/The data policy covers only the search services below/)).toBeVisible();
    expect(screen.queryByText(/No provider's own search runs/)).not.toBeInTheDocument();
  });

  it("offers only the statements a vendor's terms support, and says why the others are not", async () => {
    const user = userEvent.setup();
    render(<WebSearchSettingsView client={client()} />);
    const brave = await screen.findByRole("group", { name: "2. Brave Search setting" });
    await user.click(brave.querySelector("button[aria-expanded]") as HTMLElement);
    // The statement's own label names it, so the terms and the reason a
    // statement is not offered are read with the checkbox.
    expect(
      within(brave).getByRole("checkbox", {
        name: "This service processes my queries only in the EU or UK (Not offered)",
      }),
    ).toBeDisabled();
    expect(
      within(brave).getByRole("checkbox", {
        name: /^This service keeps no record of my queries \(.+\)$/,
      }),
    ).toBeEnabled();
  });

  it("saves a backend as it is added and the policy as it is chosen, with no Save of its own", async () => {
    const user = userEvent.setup();
    const host = client();
    render(<WebSearchSettingsView client={host} newId={() => newId} />);
    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Search service" }),
      "Mojeek",
    );
    expect(screen.queryByRole("textbox", { name: "Service address" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(host.setWebSearch).toHaveBeenCalledOnce());
    expect(
      host.setWebSearch.mock.calls[0]?.[0].settings.backends.map((entry) => entry.kind),
    ).toEqual(["searxng", "brave", "mojeek"]);
    expect(await screen.findByText("Mojeek added.")).toBeVisible();

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Data policy" }),
      "EU and ZDR",
    );
    await waitFor(() => expect(host.setWebSearch).toHaveBeenCalledTimes(2));
    const request = host.setWebSearch.mock.calls[1]?.[0];
    expect(request?.settings.policy).toBe("eu-and-zdr");
    expect(request?.settings.backends.map((entry) => entry.kind)).toEqual([
      "searxng",
      "brave",
      "mojeek",
    ]);
  });

  it("saves a move as it is made", async () => {
    const user = userEvent.setup();
    const host = client();
    render(<WebSearchSettingsView client={host} />);
    const brave = await screen.findByRole("group", { name: "2. Brave Search setting" });
    await user.click(brave.querySelector("button[aria-expanded]") as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Move 2. Brave Search up" }));
    await waitFor(() =>
      expect(
        host.setWebSearch.mock.calls[0]?.[0].settings.backends.map((entry) => entry.kind),
      ).toEqual(["brave", "searxng"]),
    );
  });

  it("shows the host's refusal as it arrived and puts the saved choice back", async () => {
    const user = userEvent.setup();
    const host = client();
    host.setWebSearch.mockResolvedValueOnce({
      kind: "refused",
      code: "statement-not-offered",
      message: "Staan has not published terms under which it keeps no record of queries.",
    } as never);
    render(<WebSearchSettingsView client={host} />);
    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Data policy" }),
      "Any",
    );
    expect(
      await screen.findByText(
        "Staan has not published terms under which it keeps no record of queries.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Data policy" })).toHaveTextContent("EU only");
  });

  it("holds Add back until a SearXNG instance has an address, and says what SearXNG does under the row", async () => {
    const user = userEvent.setup();
    render(<WebSearchSettingsView client={client()} newId={() => newId} />);
    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Search service" }),
      "SearXNG",
    );
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    expect(
      screen.getByText("The address of your SearXNG service: HTTPS, or HTTP on this computer."),
    ).toBeVisible();
    expect(screen.getByText(/SearXNG passes each query/u)).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Service address" }), "https://s.example/");
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Search service" }),
      "Mojeek",
    );
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    expect(screen.queryByText(/SearXNG passes each query/u)).not.toBeInTheDocument();
  });

  it("keeps a wrong backend address in its field and says what is wrong under it until it is valid", async () => {
    const user = userEvent.setup();
    const host = client();
    render(<WebSearchSettingsView client={host} newId={() => newId} />);
    const address = await screen.findByRole("textbox", { name: "Service address" });
    await user.type(address, "not a url");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Leaving the field says it, under the field, and marks the field.
    await user.tab();
    const problem = await screen.findByRole("alert");
    expect(problem).toHaveTextContent("Use an HTTPS address, or HTTP on this computer");
    expect(address).toHaveAttribute("aria-invalid", "true");
    expect(address).toHaveAccessibleDescription(problem.textContent ?? "");

    // Add sends nothing and keeps what was typed.
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(host.setWebSearch).not.toHaveBeenCalled();
    expect(address).toHaveValue("not a url");
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    // The line goes as soon as the address is one the host takes.
    await user.clear(address);
    await user.type(address, "https://s.example/");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(address).toHaveAttribute("aria-invalid", "false");
  });

  it("keeps the address and says the host's refusal under the add line when the host refuses it", async () => {
    const user = userEvent.setup();
    const host = client();
    host.setWebSearch.mockResolvedValueOnce({
      kind: "refused",
      code: "invalid-address",
      message: "A search service's address must use HTTPS, or HTTP on this computer.",
    } as never);
    render(<WebSearchSettingsView client={host} newId={() => newId} />);
    const address = await screen.findByRole("textbox", { name: "Service address" });
    await user.type(address, "https://s.example/");
    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(host.setWebSearch).toHaveBeenCalledOnce());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A search service's address must use HTTPS, or HTTP on this computer.",
    );
    expect(address).toHaveValue("https://s.example/");
    expect(address).toHaveAttribute("aria-invalid", "true");
    // The saved list stands as it was.
    expect(screen.queryByRole("group", { name: "3. SearXNG setting" })).not.toBeInTheDocument();
  });

  it("says a refusal that is not about the address under the add line and leaves the field unmarked", async () => {
    const user = userEvent.setup();
    const host = client();
    host.setWebSearch.mockResolvedValueOnce({
      kind: "refused",
      code: "unauthorized",
      message: "Only this host's own person can change web search.",
    } as never);
    render(<WebSearchSettingsView client={host} newId={() => newId} />);
    const address = await screen.findByRole("textbox", { name: "Service address" });
    await user.type(address, "https://s.example/");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only this host's own person can change web search.",
    );
    expect(address).toHaveValue("https://s.example/");
    expect(address).not.toHaveAttribute("aria-invalid", "true");
  });

  it("names each entry's controls by position when two entries share a kind", async () => {
    const user = userEvent.setup();
    const host = client();
    render(<WebSearchSettingsView client={host} newId={() => newId} />);
    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Search service" }),
      "SearXNG",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Service address" }),
      "https://other.search.example/",
    );
    await user.click(screen.getByRole("button", { name: "Add" }));
    const second = screen.getByRole("group", { name: "3. SearXNG setting" });
    await user.click(second.querySelector("button[aria-expanded]") as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Remove 3. SearXNG" }));
    expect(screen.queryByRole("group", { name: "3. SearXNG setting" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "1. SearXNG setting" })).toBeVisible();
  });

  it("sends a saved entry's key to the host and never shows it back", async () => {
    const user = userEvent.setup();
    const host = client();
    render(<WebSearchSettingsView client={host} />);
    const brave = await screen.findByRole("group", { name: "2. Brave Search setting" });
    await user.click(brave.querySelector("button[aria-expanded]") as HTMLElement);
    const key = screen.getByLabelText("2. Brave Search API key");
    expect(key).toHaveAttribute("type", "password");
    await user.type(key, "brave-secret");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() =>
      expect(host.setWebSearchKey).toHaveBeenCalledWith({ entryId: braveId, key: "brave-secret" }),
    );
    expect(screen.getByLabelText("2. Brave Search API key")).toHaveValue("");
  });

  it("asks for a new entry's key once it is added and saved", async () => {
    const user = userEvent.setup();
    const host = client();
    render(<WebSearchSettingsView client={host} newId={() => newId} />);
    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Search service" }),
      "Exa",
    );
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(host.setWebSearch).toHaveBeenCalledOnce());
    const exa = await screen.findByRole("group", { name: "3. Exa setting" });
    await user.click(exa.querySelector("button[aria-expanded]") as HTMLElement);
    await waitFor(() => expect(screen.getByLabelText("3. Exa API key")).toBeEnabled());
  });

  it("calls each place a query may go a search service, in every choice, and never a backend", async () => {
    const user = userEvent.setup();
    const { container } = render(<WebSearchSettingsView client={client()} />);
    const read = () => {
      const spoken = [...container.querySelectorAll("[aria-label]")].map((named) =>
        named.getAttribute("aria-label"),
      );
      expect([container.textContent, ...spoken].join("\n")).not.toMatch(/backend/i);
    };
    const sentenceOf = (id: string) =>
      document.getElementById(`${id}-description`)?.querySelector("span")?.textContent?.trim() ??
      "";
    const expectOneSentence = (sentence: string) => {
      expect(sentence).toMatch(/^[^.]+\.$/);
      expect(sentence.length).toBeLessThanOrEqual(84);
    };
    await screen.findByRole("heading", { name: "Web search services" });
    for (const policy of ["Any", "ZDR only", "EU and ZDR", "EU only"]) {
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Data policy" }),
        policy,
      );
      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Data policy" })).toBeEnabled(),
      );
      expectOneSentence(sentenceOf("web-search-policy"));
      read();
    }
    for (const service of ["Staan", "Mojeek", "Linkup", "Brave Search", "Exa", "SearXNG"]) {
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Search service" }),
        service,
      );
      expectOneSentence(sentenceOf("web-search-add"));
      read();
    }
  });

  it("says whose index a service searches, and when Linkup needs an address", async () => {
    const user = userEvent.setup();
    render(<WebSearchSettingsView client={client()} />);
    const service = await screen.findByRole("combobox", { name: "Search service" });
    const row = () => screen.getByRole("group", { name: "Add a search service setting" });
    await chooseSelectFieldOption(user, service, "Mojeek");
    expect(row()).toHaveTextContent("Its own independent index, with a key you add afterwards.");
    expect(row()).not.toHaveTextContent("ordinary one");
    await chooseSelectFieldOption(user, service, "Linkup");
    expect(row()).toHaveTextContent(
      "Its own retrieval index; give an address only if your agreement names an EU one.",
    );
    expect(row()).toHaveTextContent("Without an address, queries go to Linkup's ordinary one.");
  });

  it("says where web search is set when this window has no host to ask", () => {
    render(<WebSearchSettingsView />);
    expect(screen.getByText("Web search is set on the computer Octant runs on.")).toBeVisible();
  });
});
