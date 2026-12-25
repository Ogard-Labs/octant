import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ConfigurationSaveButton } from "./ConfigurationSaveButton";

function Form(props: { readonly disabled?: boolean; readonly children?: React.ReactNode }) {
  return (
    <form>
      <input aria-label="Address" defaultValue="https://one.example" name="address" />
      <input aria-label="Allow" name="allow" type="checkbox" />
      <input aria-label="Key" name="key" type="password" />
      {props.children}
      <ConfigurationSaveButton disabled={props.disabled === true} label="Save connection" />
    </form>
  );
}

const save = () => screen.getByRole("button", { name: "Save connection" });

describe("ConfigurationSaveButton", () => {
  it("is off until a field differs, and off again once it is put back", () => {
    render(<Form />);
    expect(save()).toBeDisabled();
    const address = screen.getByLabelText("Address");
    fireEvent.input(address, { target: { value: "https://two.example" } });
    expect(save()).toBeEnabled();
    fireEvent.input(address, { target: { value: "https://one.example" } });
    expect(save()).toBeDisabled();
  });

  it("counts a ticked box and a typed key", () => {
    render(<Form />);
    fireEvent.click(screen.getByLabelText("Allow"));
    expect(save()).toBeEnabled();
    fireEvent.click(screen.getByLabelText("Allow"));
    expect(save()).toBeDisabled();
    fireEvent.input(screen.getByLabelText("Key"), { target: { value: "new" } });
    expect(save()).toBeEnabled();
  });

  it("counts a field a choice added", async () => {
    function Choice() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)} type="button">
            Use a header
          </button>
          {open ? <input aria-label="Header" defaultValue="api-key" name="header" /> : null}
        </>
      );
    }
    render(
      <Form>
        <Choice />
      </Form>,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use a header" })));
    expect(save()).toBeEnabled();
  });

  it("stays off while the form may not be saved, whatever it holds", () => {
    render(<Form disabled />);
    fireEvent.input(screen.getByLabelText("Address"), { target: { value: "https://two.example" } });
    expect(save()).toBeDisabled();
  });
});
