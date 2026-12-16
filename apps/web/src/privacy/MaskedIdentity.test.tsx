import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { MaskedIdentity } from "./MaskedIdentity";
import { writeHideAccountIdentities } from "./hideAccountIdentities";

const EMAIL = "ada@example.test";

function markupHasValue(container: HTMLElement, value: string): boolean {
  const html = container.innerHTML;
  if (html.includes(value)) return true;
  for (const node of container.querySelectorAll("*")) {
    for (const attribute of node.attributes) {
      if (attribute.value.includes(value)) return true;
    }
  }
  return false;
}

describe("MaskedIdentity", () => {
  afterEach(() => writeHideAccountIdentities(false));

  it("draws the value unchanged when hiding is off", () => {
    writeHideAccountIdentities(false);
    const { container, rerender } = render(
      <p>
        Signed in as <MaskedIdentity className="oct-meta--mono" kind="account" value={EMAIL} />
      </p>,
    );
    expect(screen.getByText(EMAIL)).toHaveClass("oct-meta--mono");
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).toBe(`Signed in as ${EMAIL}`);
    rerender(
      <p>
        Signed in as <span className="oct-meta--mono">{EMAIL}</span>
      </p>,
    );
    expect(container.textContent).toBe(`Signed in as ${EMAIL}`);
  });

  it("keeps the real value out of text and attributes while it is masked", async () => {
    writeHideAccountIdentities(true);
    const { container } = render(<MaskedIdentity kind="email" value={EMAIL} />);
    const control = await screen.findByRole("button", { name: "Reveal email" });
    expect(control).toBeVisible();
    expect(control).not.toHaveTextContent(EMAIL);
    expect(markupHasValue(container, EMAIL)).toBe(false);
    expect(screen.queryByText(EMAIL)).toBeNull();
  });

  it("reveals on click or Enter and masks again on blur", async () => {
    const user = userEvent.setup();
    writeHideAccountIdentities(true);
    render(
      <div>
        <MaskedIdentity kind="email" value={EMAIL} />
        <button type="button">Away</button>
      </div>,
    );
    const control = await screen.findByRole("button", { name: "Reveal email" });
    await user.hover(control);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Click to reveal email");
    expect(screen.getByRole("tooltip")).not.toHaveTextContent(EMAIL);

    await user.click(control);
    expect(screen.getByText(EMAIL)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reveal email" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Away" }));
    expect(screen.queryByText(EMAIL)).toBeNull();
    expect(await screen.findByRole("button", { name: "Reveal email" })).toBeVisible();

    (await screen.findByRole("button", { name: "Reveal email" })).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText(EMAIL)).toBeVisible();
    await user.tab();
    expect(screen.queryByText(EMAIL)).toBeNull();
  });

  it("does not nest a control when it sits inside another", () => {
    writeHideAccountIdentities(true);
    render(
      <button type="button">
        Account <MaskedIdentity interactive={false} kind="name" value="Ada" />
      </button>,
    );
    expect(screen.getByRole("button", { name: "Account" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reveal name" })).toBeNull();
    expect(screen.queryByText("Ada")).toBeNull();
  });
});
