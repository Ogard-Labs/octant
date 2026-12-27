import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { IntegrationServiceCard } from "./IntegrationServiceCard";

describe("IntegrationServiceCard", () => {
  it("leads with the service's own mark and shows its state as the row's words until there is an account", () => {
    render(
      <IntegrationServiceCard
        action={<button type="button">Connect</button>}
        detail="Reads pull requests and checks."
        id="settings-github"
        mark="github"
        name="GitHub"
        state={{ tone: "off", label: "Not connected" }}
      />,
    );
    const card = screen.getByRole("region", { name: "GitHub" });
    const heading = within(card).getByRole("heading", { name: "GitHub" });
    expect(heading.parentElement?.querySelector(".settings-section-mark svg path")).not.toBeNull();
    const state = within(card).getByText("Not connected").closest(".state-word") as HTMLElement;
    // Off is a word alone: only what works, needs you or failed has a mark.
    expect(state.querySelector("svg")).toBeNull();
    expect(state).toHaveClass("prov-state");
    expect(state).not.toHaveAttribute("data-tone");
    expect(state.closest(".integration-card__account")).not.toBeNull();
    // The state is said once: beside Connect it would read as a second button.
    expect(card.querySelector(".integration-card__actions .prov-state")).toBeNull();
  });

  it("puts the account on the row's edge and its state before the actions once it is connected", () => {
    render(
      <IntegrationServiceCard
        account="Signed in"
        id="settings-linear"
        mark="linear"
        name="Linear"
        state={{ tone: "ok", label: "Connected" }}
      />,
    );
    const card = screen.getByRole("region", { name: "Linear" });
    expect(card.querySelector(".integration-card__account")).toHaveTextContent("Signed in");
    const state = within(card).getByText("Connected").closest(".state-word") as HTMLElement;
    expect(state).toHaveAttribute("data-tone", "positive");
    expect(state.closest(".integration-card__actions")).not.toBeNull();
  });

  it("stands without a mark for a service that has none", () => {
    render(<IntegrationServiceCard id="settings-other" mark="no-such-service" name="Other" />);
    const heading = screen.getByRole("heading", { name: "Other" });
    expect(heading.parentElement?.querySelector(".settings-section-mark")).toBeNull();
  });

  it("keeps its rows mounted and hidden until Manage opens them", async () => {
    render(
      <IntegrationServiceCard
        id="settings-gitlab"
        mark="gitlab"
        name="GitLab"
        rows={<p>Hosts Octant can reach</p>}
      />,
    );
    const manage = screen.getByRole("button", { name: "Manage GitLab" });
    expect(manage).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Hosts Octant can reach")).not.toBeVisible();
    await userEvent.click(manage);
    expect(screen.getByText("Hosts Octant can reach")).toBeVisible();
  });
});
