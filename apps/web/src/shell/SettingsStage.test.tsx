import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import type { OctantInstructionsView } from "@octant/contracts/octant-instructions";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantInstructionsSettings } from "../settings/OctantInstructionsSettings";
import { SettingsPages } from "./SettingsPages";
import { BehindSettings, SettingsStage } from "./SettingsStage";
import { useSettingsSaved } from "./useSettingsSaved";

/** A form with its own Save, a secret beside it, and the count of the visit that drew it. */
function Form(props: { readonly visit: number; readonly host: string }) {
  const [secret, setSecret] = useState("");
  return (
    <form aria-label="Settings form" data-visit={props.visit}>
      <p>{props.host}</p>
      <input aria-label="Name" />
      <input
        aria-label="Key"
        onChange={(event) => setSecret(event.target.value)}
        type="password"
        value={secret}
      />
      <textarea aria-label="Private key" data-secret="" />
      <input aria-label="Search" type="search" />
      <output>{secret.length}</output>
    </form>
  );
}

/** A page with a dialog open over it, whose words the page holds, as Settings' forms do. */
function PageWithDialog() {
  const [name, setName] = useState("");
  const [passphrase, setPassphrase] = useState("");
  return (
    <OctantDialog label="New key" onClose={vi.fn()} open>
      <input aria-label="Key name" onChange={(event) => setName(event.target.value)} value={name} />
      <input
        aria-label="Passphrase"
        onChange={(event) => setPassphrase(event.target.value)}
        type="password"
        value={passphrase}
      />
    </OctantDialog>
  );
}

/** A page whose name is saved as its field is left, with the row's Saved mark. */
function NamePage(props: { readonly save: (name: string) => Promise<boolean> }) {
  const { acknowledge, rowEvents } = useSettingsSaved();
  return (
    <div {...rowEvents}>
      <div data-setting-id="name">
        <input
          aria-label="Name"
          defaultValue="Ada"
          onBlur={(event) => void acknowledge(props.save(event.currentTarget.value))}
        />
      </div>
    </div>
  );
}

function renderNamePage(save: (name: string) => Promise<boolean>) {
  const page = (open: boolean) => (
    <SettingsStage open={open}>{() => <NamePage save={save} />}</SettingsStage>
  );
  return { page, ...render(page(true)) };
}

function stage(open: boolean, host = "This Mac") {
  return <SettingsStage open={open}>{(visit) => <Form host={host} visit={visit} />}</SettingsStage>;
}

describe("SettingsStage", () => {
  it("takes Settings down when the person leaves, and draws it fresh on the next visit", () => {
    const { container, rerender } = render(stage(true));
    expect(screen.getByRole("form")).toHaveAttribute("data-visit", "1");
    rerender(stage(false));
    expect(container).toBeEmptyDOMElement();
    rerender(stage(true, "Studio"));
    expect(screen.getByRole("form")).toHaveAttribute("data-visit", "2");
    expect(screen.getByText("Studio")).toBeVisible();
  });

  it("draws nothing before Settings is first opened", () => {
    const draw = vi.fn(() => <p>Settings</p>);
    const { container } = render(<SettingsStage open={false}>{draw}</SettingsStage>);
    expect(container).toBeEmptyDOMElement();
    expect(draw).not.toHaveBeenCalled();
  });

  it("closes an empty Settings layer and counts the next visit", () => {
    const { container, rerender } = render(<SettingsStage open>{() => null}</SettingsStage>);
    rerender(stage(false));
    expect(container).toBeEmptyDOMElement();
    rerender(stage(true));
    expect(screen.getByRole("form")).toHaveAttribute("data-visit", "2");
  });

  it("keeps text the person typed out of sight until they come back, and empties a secret", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(stage(true));
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.type(name, "Half a name");
    await user.type(screen.getByLabelText("Key"), "k-123");
    await user.type(screen.getByLabelText("Private key"), "-----BEGIN");
    expect(screen.getByRole("status")).toHaveTextContent("5");

    rerender(stage(false, "Studio"));
    expect(container.querySelector(".settings-layer")).toHaveAttribute("hidden");
    expect(name).not.toBeVisible();
    // Nothing is left of the secret, in the field or in what the form holds.
    expect(screen.getByLabelText("Key")).toHaveValue("");
    expect(screen.getByLabelText("Private key")).toHaveValue("");
    expect(container.querySelector("output")).toHaveTextContent("0");
    // Kept as it was, not redrawn for a window the person has left it for.
    expect(screen.getByText("This Mac")).toBeInTheDocument();

    rerender(stage(true, "Studio"));
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(name);
    expect(name).toBeVisible();
    expect(name).toHaveValue("Half a name");
    expect(screen.getByText("Studio")).toBeVisible();
  });

  it("keeps nothing for a search, a secret alone or text that was cleared", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(stage(true));
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "theme");
    await user.type(screen.getByLabelText("Key"), "k-123");
    await user.type(screen.getByLabelText("Private key"), "-----BEGIN");
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.type(name, "Half");
    fireEvent.input(name, { target: { value: "" } });
    rerender(stage(false));
    expect(container).toBeEmptyDOMElement();
  });

  it("lets a field that saves as it loses focus save, also one that was cleared, and goes once the host took it", async () => {
    const user = userEvent.setup();
    for (const accepts of [true, false]) {
      const answer = Promise.withResolvers<boolean>();
      const save = vi.fn((_name: string) => answer.promise);
      const { page, container, rerender, unmount } = renderNamePage(save);
      await user.clear(screen.getByRole("textbox", { name: "Name" }));
      rerender(page(false));
      expect(save).toHaveBeenCalledExactlyOnceWith("");
      // The host has not answered: what was typed is not lost yet.
      expect(container.querySelector(".settings-layer")).toHaveAttribute("hidden");
      await act(async () => answer.resolve(accepts));
      expect(container.querySelector(".settings-layer") === null).toBe(accepts);
      unmount();
    }
  });

  it("keeps a field the person emptied, until what it held stands there again", async () => {
    const user = userEvent.setup();
    const page = (open: boolean) => (
      <SettingsStage open={open}>
        {() => (
          <form aria-label="Settings form">
            <textarea aria-label="Instructions" defaultValue="Write short." />
          </form>
        )}
      </SettingsStage>
    );
    const { container, rerender } = render(page(true));
    const field = () => screen.getByRole("textbox", { name: "Instructions" });
    await user.clear(field());
    rerender(page(false));
    rerender(page(true));
    expect(field()).toHaveValue("");
    await user.type(field(), "Write short.");
    rerender(page(false));
    expect(container).toBeEmptyDOMElement();
  });

  it("takes an open dialog away with Settings, and brings it back with its text but no secret", async () => {
    const user = userEvent.setup();
    const page = (open: boolean) => (
      <SettingsStage open={open}>{() => <PageWithDialog />}</SettingsStage>
    );
    const { rerender } = render(page(true));
    await user.type(screen.getByRole("textbox", { name: "Key name" }), "Work laptop");
    await user.type(screen.getByLabelText("Passphrase"), "k-123");

    rerender(page(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    rerender(page(true));
    expect(await screen.findByRole("dialog", { name: "New key" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Key name" })).toHaveValue("Work laptop");
    expect(screen.getByLabelText("Passphrase")).toHaveValue("");
  });

  it("keeps a dialog whose fields hold their own words, for as many visits as it takes", async () => {
    const user = userEvent.setup();
    const close = vi.fn();
    const page = (open: boolean, dialog = true) => (
      <SettingsStage open={open}>
        {() => (
          <OctantDialog label="Add account" onClose={close} open={dialog}>
            <input aria-label="Command" />
            <input aria-label="Token" type="password" />
          </OctantDialog>
        )}
      </SettingsStage>
    );
    const { rerender } = render(page(true));
    await user.type(screen.getByRole("textbox", { name: "Command" }), "gh auth token");
    await user.type(screen.getByLabelText("Token"), "k-123");

    // The second time nothing more is typed before Settings is left again.
    for (const _visit of [1, 2]) {
      rerender(page(false));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByLabelText("Command")).not.toBeVisible();
      expect(screen.getByLabelText("Token")).toHaveValue("");
      rerender(page(true));
      expect(await screen.findByRole("dialog", { name: "Add account" })).toBeVisible();
      expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("gh auth token");
    }
    expect(close).not.toHaveBeenCalled();

    // Closed by the person, it goes with what was in it.
    rerender(page(true, false));
    await waitFor(() => expect(screen.queryByLabelText("Command")).toBeNull());
  });

  it("lets go of the text once it has been saved or thrown away on a later visit", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(stage(true));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Half");
    rerender(stage(false));
    rerender(stage(true));
    await user.clear(screen.getByRole("textbox", { name: "Name" }));
    rerender(stage(false));
    expect(container).toBeEmptyDOMElement();
  });
});

describe("text that has been saved", () => {
  function instructionsClient() {
    let text = "";
    let reads = 0;
    const view = () =>
      ({
        kind: "octant-instructions",
        canChange: true,
        version: 1,
        orchestrationVersion: 1,
        instructions: text,
        orchestration: "",
      }) as OctantInstructionsView;
    const client = {
      read: async () => {
        reads += 1;
        return view();
      },
      change: async (command) => {
        if ("instructions" in command) text = command.instructions;
        return view();
      },
    } as OctantInstructionsClient;
    return { client, reads: () => reads, onPhone: (next: string) => (text = next) };
  }
  const saveButton = () => screen.getAllByRole("button", { name: "Save" })[0] as HTMLElement;

  it("lets go of it on leaving though the field still shows it, and reads the host again", async () => {
    const user = userEvent.setup();
    const host = instructionsClient();
    const page = (open: boolean) => (
      <SettingsStage open={open}>
        {() => <OctantInstructionsSettings client={host.client} />}
      </SettingsStage>
    );
    const { container, rerender } = render(page(true));
    const field = () => screen.findByRole("textbox", { name: "Your instructions" });
    await user.type(await field(), "Write short.");

    // Not saved yet, it is kept.
    rerender(page(false));
    expect(container.querySelector(".settings-layer")).not.toBeNull();
    rerender(page(true));
    expect(await field()).toHaveValue("Write short.");

    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeDisabled());
    rerender(page(false));
    expect(container).toBeEmptyDOMElement();

    host.onPhone("Changed on the phone.");
    rerender(page(true));
    await waitFor(async () => expect(await field()).toHaveValue("Changed on the phone."));
    expect(host.reads()).toBe(2);
  });

  it("lets go of a number its row said Saved for, and keeps one the host refused", async () => {
    const user = userEvent.setup();
    function Page(props: { readonly accepts: boolean }) {
      const { acknowledge, rowEvents } = useSettingsSaved();
      return (
        <div {...rowEvents}>
          <div data-setting-id="limit">
            <input
              aria-label="Limit"
              onChange={() => void acknowledge(Promise.resolve(props.accepts))}
              type="number"
            />
          </div>
        </div>
      );
    }
    for (const accepts of [true, false]) {
      const page = (open: boolean) => (
        <SettingsStage open={open}>{() => <Page accepts={accepts} />}</SettingsStage>
      );
      const { container, rerender, unmount } = render(page(true));
      await user.type(screen.getByRole("spinbutton", { name: "Limit" }), "12");
      await act(async () => undefined);
      rerender(page(false));
      expect(container.querySelector(".settings-layer") === null).toBe(accepts);
      unmount();
    }
  });
});

describe("SettingsPages", () => {
  function pages(page: "instructions" | "text", host = "This Mac") {
    return (
      <SettingsPages page={page}>
        {page === "text" ? <p>Fonts</p> : <Form host={host} visit={1} />}
      </SettingsPages>
    );
  }

  it("keeps a page's unsaved text, but no secret, while another page is in front", async () => {
    const user = userEvent.setup();
    const { rerender } = render(pages("instructions"));
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.type(name, "Half a name");
    await user.type(screen.getByLabelText("Key"), "k-123");

    rerender(pages("text"));
    expect(screen.getByText("Fonts")).toBeVisible();
    expect(name).not.toBeVisible();
    expect(screen.getByLabelText("Key")).toHaveValue("");

    rerender(pages("instructions", "Studio"));
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(name);
    expect(name).toBeVisible();
    expect(name).toHaveValue("Half a name");
    expect(screen.getByText("Studio")).toBeVisible();
    expect(screen.queryByText("Fonts")).toBeNull();
  });

  it("takes a page down when the save its field made on leaving is answered, unless the person is back", async () => {
    const user = userEvent.setup();
    const answers: Array<PromiseWithResolvers<boolean>> = [];
    const save = async () => {
      const answer = Promise.withResolvers<boolean>();
      answers.push(answer);
      return answer.promise;
    };
    function Pages(props: { readonly page: "name" | "text" }) {
      const { acknowledge, rowEvents } = useSettingsSaved();
      return (
        <div {...rowEvents}>
          <SettingsPages page={props.page}>
            {props.page === "text" ? (
              <p>Fonts</p>
            ) : (
              <div data-setting-id="name">
                <input aria-label="Name" onBlur={() => void acknowledge(save())} />
              </div>
            )}
          </SettingsPages>
        </div>
      );
    }
    const { rerender } = render(<Pages page="name" />);
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.type(name, "Ada");
    rerender(<Pages page="text" />);
    expect(answers).toHaveLength(1);
    expect(name).not.toBeVisible();
    // Back before the answer: the field in front is not taken away.
    rerender(<Pages page="name" />);
    await act(async () => answers[0]?.resolve(true));
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(name);

    await user.type(name, " Example");
    rerender(<Pages page="text" />);
    expect(answers).toHaveLength(2);
    expect(name).toBeInTheDocument();
    await act(async () => answers[1]?.resolve(true));
    expect(name).not.toBeInTheDocument();
  });

  it("takes a page with nothing unsaved down, so it is drawn fresh the next time", () => {
    const { rerender } = render(pages("instructions"));
    const name = screen.getByRole("textbox", { name: "Name" });
    rerender(pages("text"));
    expect(name).not.toBeInTheDocument();
    rerender(pages("instructions"));
    expect(screen.getByRole("textbox", { name: "Name" })).not.toBe(name);
  });

  it("puts a page's dialog away with it", async () => {
    const user = userEvent.setup();
    const page = (front: "dialog" | "text") => (
      <SettingsPages page={front}>
        {front === "dialog" ? <PageWithDialog /> : <p>Fonts</p>}
      </SettingsPages>
    );
    const { rerender } = render(page("dialog"));
    await user.type(screen.getByRole("textbox", { name: "Key name" }), "Work laptop");
    rerender(page("text"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(page("dialog"));
    expect(await screen.findByRole("dialog", { name: "New key" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Key name" })).toHaveValue("Work laptop");
  });
});

describe("BehindSettings", () => {
  it("puts a dialog away with the page it was opened from, and leaves others where they are", async () => {
    const user = userEvent.setup();
    const close = vi.fn();
    const window = (covered: boolean, elsewhere: boolean) => (
      <>
        <BehindSettings covered={covered}>
          <OctantDialog label="New image" onClose={close} open>
            <textarea aria-label="Prompt" />
          </OctantDialog>
        </BehindSettings>
        <OctantDialog label="Add Project" onClose={vi.fn()} open={elsewhere}>
          <p>Folder</p>
        </OctantDialog>
      </>
    );
    const { rerender } = render(window(false, false));
    await user.type(screen.getByRole("textbox", { name: "Prompt" }), "A harbour at dusk");

    rerender(window(true, false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The sidebar is still there beside Settings, and so is what it opens.
    rerender(window(true, true));
    expect(await screen.findByRole("dialog", { name: "Add Project" })).toBeVisible();

    rerender(window(false, false));
    expect(await screen.findByRole("dialog", { name: "New image" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Prompt" })).toHaveValue("A harbour at dusk");
    expect(close).not.toHaveBeenCalled();
  });
});
