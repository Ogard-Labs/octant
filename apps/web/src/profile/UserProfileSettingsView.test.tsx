import type { UserProfile } from "@octant/contracts/user-profile";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { writeHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { UserProfileSettingsView } from "./UserProfileSettingsView";

const empty: UserProfile = { accent: "indigo", avatar: { kind: "initials" } };
const stored: UserProfile = { displayName: "Ada", accent: "teal", avatar: { kind: "initials" } };

/** The fields wait behind the row's own button. */
async function openFields(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Edit" }));
}

function row() {
  return screen.getByRole("group", { name: "Your profile setting" });
}

describe("UserProfileSettingsView", () => {
  it("stands as one row until Edit unfolds the fields, and Done folds them away", async () => {
    const user = userEvent.setup();
    render(<UserProfileSettingsView onSettingsChange={vi.fn()} profile={stored} />);

    expect(within(row()).getByText("Ada")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    const edit = screen.getByRole("button", { name: "Edit" });
    expect(edit).toHaveAttribute("aria-expanded", "false");

    await user.click(edit);
    const done = screen.getByRole("button", { name: "Done" });
    expect(done).toBe(edit);
    expect(done).toHaveAttribute("aria-expanded", "true");
    const fields = screen.getByRole("group", { name: "Your profile's fields" });
    expect(done).toHaveAttribute("aria-controls", fields.id);
    expect(within(fields).getByLabelText("Name")).toHaveValue("Ada");

    await user.click(done);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("opens the fields when a link or a search result names the profile", () => {
    const view = render(<UserProfileSettingsView onSettingsChange={vi.fn()} profile={stored} />);
    expect(screen.queryByRole("textbox")).toBeNull();

    view.rerender(<UserProfileSettingsView focused onSettingsChange={vi.fn()} profile={stored} />);
    expect(screen.getByLabelText("Name")).toBeVisible();
    // A link lands on the row's own button, as it does on every setting row.
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();
  });

  it("can be folded again while the link that opened it still stands", async () => {
    const user = userEvent.setup();
    render(<UserProfileSettingsView focused onSettingsChange={vi.fn()} profile={stored} />);

    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("draws no initials while names are hidden", () => {
    onTestFinished(() => writeHideAccountIdentities(false));
    const face = () => row().querySelector(".setrow-lead")?.textContent;
    render(<UserProfileSettingsView onSettingsChange={vi.fn()} profile={stored} />);
    expect(face()).toBe("A");

    act(() => writeHideAccountIdentities(true));

    expect(face()).toBe("");
    expect(within(row()).queryByText("Ada")).toBeNull();
  });

  it("draws no initials and no name under the Settings display mask", () => {
    const mounted = render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <UserProfileSettingsView onSettingsChange={vi.fn()} profile={stored} />
      </SettingsDisplayMaskContext>,
    );
    expect(row().querySelector(".setrow-lead")?.textContent).toBe("");
    expect(mounted.container.innerHTML).not.toContain("Ada");
  });

  it("adopts a profile the host loads while this view is already open", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    const view = render(
      <UserProfileSettingsView onSettingsChange={onSettingsChange} profile={empty} />,
    );
    await openFields(user);

    // Another window wrote a profile, or a conflict forced a reload. Keeping
    // the draft from before would let the next settled edit put it back.
    view.rerender(<UserProfileSettingsView onSettingsChange={onSettingsChange} profile={stored} />);

    expect(screen.getByLabelText("Name")).toHaveValue("Ada");
  });

  it("keeps an edit in progress rather than replacing it mid-typing", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    const view = render(
      <UserProfileSettingsView onSettingsChange={onSettingsChange} profile={empty} />,
    );
    await openFields(user);

    await user.type(screen.getByLabelText("Name"), "Grace");
    view.rerender(<UserProfileSettingsView onSettingsChange={onSettingsChange} profile={stored} />);

    expect(screen.getByLabelText("Name")).toHaveValue("Grace");
  });

  it("writes the profile only once an edit settles", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(<UserProfileSettingsView onSettingsChange={onSettingsChange} profile={empty} />);
    await openFields(user);

    await user.type(screen.getByLabelText("Name"), "Ada");
    expect(onSettingsChange).not.toHaveBeenCalled();

    await user.tab();
    expect(onSettingsChange).toHaveBeenCalledWith({
      userProfile: expect.objectContaining({ displayName: "Ada" }),
    });
  });

  it("writes what was typed when Done folds the fields", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(<UserProfileSettingsView onSettingsChange={onSettingsChange} profile={empty} />);
    await openFields(user);

    await user.type(screen.getByLabelText("Name"), "Ada");
    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(onSettingsChange).toHaveBeenCalledWith({
      userProfile: expect.objectContaining({ displayName: "Ada" }),
    });
  });
});
