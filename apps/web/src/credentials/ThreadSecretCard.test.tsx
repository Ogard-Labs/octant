import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  ThreadSecretAnswer,
  ThreadSecretCommandResult,
  ThreadSecretRequestCard as Card,
} from "@octant/contracts/thread-secrets";
import { ThreadSecretCard } from "./ThreadSecretCard";

const ID = "00000000-0000-4000-8000-000000000001";
const REMEMBERED = "00000000-0000-4000-8000-000000000002";
const card: Card = {
  id: ID,
  threadId: "thread",
  name: "DEPLOY_TOKEN",
  label: "Deploy token",
  kind: "token",
  reason: "Publish the preview build.",
  delivery: "file",
  fields: [{ name: "DEPLOY_TOKEN", label: "Deploy token", secret: true }],
  lifetimes: ["this-command", "this-turn", "1-hour", "24-hours", "until-archived", "remember"],
  defaultLifetime: "24-hours",
  sources: ["pasted"],
  remembered: [],
  state: "pending",
};
const fields: Card = {
  ...card,
  name: "SERVICE",
  label: "Service sign-in",
  fields: [
    { name: "EMAIL", label: "Email", placeholder: "you@example.com", secret: false },
    { name: "PASSWORD", label: "Password", secret: true },
  ],
};

const setup = (
  over: Partial<Card> | Card = {},
  answer: (value: ThreadSecretAnswer) => Promise<ThreadSecretCommandResult> = async () => ({
    status: "accepted",
  }),
) => {
  const user = userEvent.setup();
  const send = vi.fn(answer);
  const view = render(<ThreadSecretCard card={{ ...card, ...over }} answer={send} />);
  return { user, send, view };
};
const input = (label = "Deploy token") => screen.getByLabelText(label, { selector: "input" });
const READS = "Commands in this thread can read it for 24 hours.";
const save = () => screen.getByRole("button", { name: "Save securely" });

describe("the secret card", () => {
  it("asks as a sign-in: the title, the reason and one masked input, then Decline and Save securely last at its foot", () => {
    setup();
    const form = screen.getByRole("form", { name: "Deploy token" });
    expect(form).toHaveTextContent(/^Sign-in/);
    expect(screen.getByText("Publish the preview build.")).toBeInTheDocument();
    expect(input()).toHaveAttribute("type", "password");
    expect(save()).toBeDisabled();
    // The answer no longer sits in the field's row, beside what is typed.
    const row = input().closest(".thread-secret-card__row");
    expect(row).not.toBeNull();
    expect(
      within(row as HTMLElement).queryByRole("button", { name: "Save securely" }),
    ).not.toBeInTheDocument();
    // The quiet way out first, the answer that saves last in the accent.
    const answers = Array.from(form.querySelectorAll("[data-ask-answer]"));
    expect(
      answers.map((button) => [button.textContent, button.getAttribute("data-variant")]),
    ).toEqual([
      ["Decline", "secondary"],
      ["Save securely", "ask"],
    ]);
    expect(input().compareDocumentPosition(save())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole("button", { name: "Decline" })).toBeEnabled();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("saves from the keyboard once, exactly as typed, for the chosen time", async () => {
    const { user, send } = setup();
    await user.type(input(), "  two words  {Enter}");
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({
      id: ID,
      action: "save",
      lifetime: "24-hours",
      fields: [{ name: "DEPLOY_TOKEN", source: "pasted", value: "  two words  " }],
    });
    expect(input()).toHaveValue("");
  });

  it("sends a value of several lines exactly as pasted, and shows none of it", async () => {
    const { user, send } = setup();
    const key = "-----BEGIN KEY-----\r\nabc def\r\n-----END KEY-----\r\n";
    await user.click(input());
    await user.paste(key);
    expect(input()).toHaveValue("3 lines pasted");
    expect(input()).toHaveAttribute("readonly");
    expect(document.body.innerHTML).not.toContain("abc def");
    await user.click(save());
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: [{ name: "DEPLOY_TOKEN", source: "pasted", value: key }],
      }),
    );
  });

  it("starts over when pasted lines are cleared", async () => {
    const { user } = setup();
    await user.click(input());
    await user.paste("one\ntwo");
    await user.click(screen.getByRole("button", { name: "Clear Deploy token" }));
    expect(input()).toHaveValue("");
    expect(input()).not.toHaveAttribute("readonly");
    expect(save()).toBeDisabled();
  });

  it.each([
    ["three\nfour\n", "three\nfour\n"],
    ["single-value\n", "single-value"],
  ])(
    "replaces pasted lines with what is pasted next, and nothing of their count (%j)",
    async (next, value) => {
      const { user, send } = setup();
      await user.click(input());
      await user.paste("one\ntwo");
      await user.click(input());
      await user.paste(next);
      await user.click(save());
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          fields: [{ name: "DEPLOY_TOKEN", source: "pasted", value }],
        }),
      );
    },
  );

  it("keeps pasted lines when what is pasted next has no text", async () => {
    const { user } = setup();
    await user.click(input());
    await user.paste("one\ntwo");
    fireEvent.paste(input(), { clipboardData: { getData: () => "" } });
    expect(input()).toHaveValue("2 lines pasted");
    expect(save()).toBeEnabled();
  });

  it("hides a value pasted over lines that replaced a shown one", async () => {
    const { user } = setup();
    await user.type(input(), "first-value");
    await user.click(screen.getByRole("button", { name: "Show Deploy token" }));
    expect(input()).toHaveAttribute("type", "text");
    await user.click(input());
    await user.paste("one\ntwo");
    await user.paste("second-value");
    expect(input()).toHaveValue("second-value");
    expect(input()).toHaveAttribute("type", "password");
  });

  it("takes one line pasted with its line break as that line", async () => {
    const { user } = setup();
    await user.click(input());
    await user.paste("token-value\n");
    expect(input()).not.toHaveAttribute("readonly");
  });

  it("does not cut a value that is too long", async () => {
    const { user } = setup();
    await user.click(input());
    await user.paste("x".repeat(4097));
    expect(input()).toHaveValue("");
    expect(screen.getByRole("alert")).toHaveTextContent("longer than 4,096 characters");
  });

  it("does not take blank text for an answer", async () => {
    const { user, send } = setup();
    await user.type(input(), "   {Enter}");
    expect(save()).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });

  it("lets the person see what they typed, and hides it again when it is sent", async () => {
    const { user } = setup();
    await user.type(input(), "dummy-token");
    const show = screen.getByRole("button", { name: "Show Deploy token" });
    await user.click(show);
    expect(input()).toHaveAttribute("type", "text");
    await user.click(save());
    expect(input()).toHaveAttribute("type", "password");
  });

  it("declines without sending what was typed", async () => {
    const { user, send } = setup();
    await user.type(input(), "private-token");
    await user.click(screen.getByRole("button", { name: "Decline" }));
    expect(send).toHaveBeenCalledWith({ id: ID, action: "decline" });
  });

  it("says who can read it and for how long, in Octant's words, and keeps up with the choice", async () => {
    const { user, send } = setup();
    expect(
      screen.getByText(
        "Token kept out of messages. Commands in this thread can read it for 24 hours.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Keep for" }));
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(options).toEqual([
      "This command",
      "This turn",
      "1 hour",
      "24 hours",
      "Until archived",
      "Remember",
    ]);
    await user.click(await screen.findByRole("option", { name: "This turn" }));
    expect(
      screen.getByText(
        "Token kept out of messages. Commands in this thread can read it until this turn ends.",
      ),
    ).toBeInTheDocument();
    await user.type(input(), "dummy-token{Enter}");
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ lifetime: "this-turn" }));
  });

  it("says no command reads a handle", () => {
    setup({ delivery: "handle" });
    expect(
      screen.getByText("Token kept out of messages. Only an Octant tool can use it, for 24 hours."),
    ).toBeInTheDocument();
  });

  it("says in Octant's words what a value asked for as a webhook signing secret is used for", () => {
    setup({ delivery: "handle", purpose: "webhook-signing-secret" });
    expect(
      screen.getByText(
        "Octant uses this only as a webhook endpoint's signing secret, replacing the one it has.",
      ),
    ).toBeInTheDocument();
  });

  it("starts on the lifetime the host chose and offers only the host's", async () => {
    const { user } = setup({
      lifetimes: ["this-command", "this-turn"],
      defaultLifetime: "this-turn",
    });
    expect(screen.getByRole("combobox", { name: "Keep for" })).toHaveTextContent("This turn");
    await user.click(screen.getByRole("combobox", { name: "Keep for" }));
    expect(await screen.findAllByRole("option")).toHaveLength(2);
  });

  it("warns about an account password in Octant's words", () => {
    setup({
      kind: "account-password",
      lifetimes: ["this-command", "this-turn", "24-hours"],
    });
    expect(
      screen.getByText(/unlocks this whole computer, not only what the agent asked for/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/type it into a system dialog yourself/i)).toBeInTheDocument();
    expect(screen.getByText(/^Account password kept out of messages/)).toBeInTheDocument();
  });

  it("names only what is hidden, and never calls a password a token", () => {
    const asked = (...labels: ReadonlyArray<readonly [label: string, secret: boolean]>) => ({
      fields: labels.map(([label, secret], index) => ({ name: `FIELD_${index}`, label, secret })),
    });
    for (const [card, words] of [
      [asked(["Deploy token", true]), `Token kept out of messages. ${READS}`],
      [asked(["Database password", true]), `Password kept out of messages. ${READS}`],
      [asked(["API key", true]), `Key kept out of messages. ${READS}`],
      [asked(["Client secret", true]), `Secret kept out of messages. ${READS}`],
      // What is typed into a field that shows it can come up in the thread.
      [asked(["Email", false], ["Password", true]), `Password kept out of messages. ${READS}`],
      [
        asked(["Client ID", false], ["Client secret", true]),
        `Secret kept out of messages. ${READS}`,
      ],
      [
        asked(["Region", false], ["Access key", true], ["Session token", true]),
        "Secrets kept out of messages. Commands in this thread can read them for 24 hours.",
      ],
      [asked(["Region", false]), READS],
      [asked(["Username", true], ["Password", true]), `Sign-in kept out of messages. ${READS}`],
      [
        asked(["Client ID", true], ["Client secret", true]),
        `What you enter is kept out of messages. ${READS}`,
      ],
      // A one-time code is too short to hide, and no word may seem to speak for it.
      [asked(["One-time code", true]), READS],
      [
        asked(["Password", true], ["One-time code", true]),
        `Password kept out of messages. ${READS}`,
      ],
      [asked(["Client secret", true], ["One-time code", true]), READS],
    ] as const) {
      const { view } = setup(card);
      expect(screen.getByText(words)).toBeInTheDocument();
      view.unmount();
    }
  });

  it("promises nothing while a value is too short to hide, and says so in the promise's place", async () => {
    const { user } = setup();
    const promised = `Token kept out of messages. ${READS}`;
    const warned = `Token too short to hide. ${READS}`;
    expect(input()).toHaveAccessibleDescription(promised);
    for (const [typed, words] of [
      ["hunter", warned],
      ["482913", warned],
      ["hunter-2", promised],
    ] as const) {
      await user.clear(input());
      await user.type(input(), typed);
      expect(input(), typed).toHaveAccessibleDescription(words);
      expect(screen.queryAllByText(/too short to hide/i)).toHaveLength(words === warned ? 1 : 0);
    }
  });

  it("names the one that is too short to hide, unless the word could be another's", async () => {
    for (const [labels, typed, words] of [
      [["One-time code"], ["482913"], "Code too short to hide."],
      [["Client secret"], ["hunter"], "Secret too short to hide."],
      [["Password", "One-time code"], ["hunter-2", "482913"], "Code too short to hide."],
      [["Password", "One-time code"], ["hunter", "482913"], "Too short to hide."],
      [["Password", "One-time password"], ["hunter-2", "482913"], "Too short to hide."],
      [["Client ID", "Client secret"], ["client-7", "hunter"], "Too short to hide."],
    ] as const) {
      const { user, view } = setup({
        fields: labels.map((label, index) => ({ name: `FIELD_${index}`, label, secret: true })),
      });
      for (const [index, label] of labels.entries()) {
        await user.type(input(label), typed[index] ?? "");
      }
      expect(screen.getByText(`${words} ${READS}`), labels.join(", ")).toBeInTheDocument();
      view.unmount();
    }
  });

  it("opens the setup page the card carries, and shows where it goes", () => {
    setup({ url: "https://xn--pple-43d.com/settings/tokens" });
    const link = screen.getByRole("link", { name: "Open xn--pple-43d.com" });
    expect(link).toHaveAttribute("href", "https://xn--pple-43d.com/settings/tokens");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("https://xn--pple-43d.com/settings/tokens")).toBeInTheDocument();
  });

  it.each([
    ["Deploy token", "token", "Paste token"],
    ["Password", "token", "Enter password"],
    ["Login for this Mac", "account-password", "Enter password"],
    ["Search API key", "token", "Paste key"],
    ["Verification code", "token", "Enter code"],
    ["Client secret", "token", "Enter value"],
  ] as const)("says in an empty %s field what goes there", (label, kind, hint) => {
    setup({ kind, label, fields: [{ name: "DEPLOY_TOKEN", label, secret: true }] });
    // The hint is no label: the field keeps its own name.
    expect(input(label)).toHaveAttribute("placeholder", hint);
  });

  it("asks for a value in a field that shows what is typed, and lets the agent's hint go first", () => {
    setup({
      ...fields,
      fields: [
        { name: "WORKSPACE", label: "Workspace key name", secret: false },
        { name: "PASSWORD", label: "Password", placeholder: "At least 12 letters", secret: true },
      ],
    });
    expect(input("Workspace key name")).toHaveAttribute("placeholder", "Enter value");
    expect(input("Password")).toHaveAttribute("placeholder", "At least 12 letters");
  });

  it("keeps password managers and autofill off the field", () => {
    setup();
    expect(input()).toHaveAttribute("autocomplete", "off");
    expect(input()).toHaveAttribute("data-1p-ignore");
    expect(input()).toHaveAttribute("spellcheck", "false");
  });

  it("focuses the first empty input when the card is clicked, and nothing when text is selected", async () => {
    const { user } = setup(fields);
    await user.type(input("Email"), "person@example.com");
    await user.click(screen.getByText("Publish the preview build."));
    expect(input("Password")).toHaveFocus();
  });
});

describe("a secret card with several fields", () => {
  it("stacks labelled inputs, shows a plain one as typed, and saves only once all are filled", async () => {
    const { user, send } = setup(fields);
    expect(screen.getByRole("form", { name: "Service sign-in" })).toBeInTheDocument();
    expect(input("Email")).toHaveAttribute("type", "text");
    expect(input("Email")).toHaveAttribute("placeholder", "you@example.com");
    expect(input("Password")).toHaveAttribute("type", "password");
    expect(screen.queryByRole("button", { name: "Show Email" })).not.toBeInTheDocument();
    await user.type(input("Email"), "person@example.com");
    expect(save()).toBeDisabled();
    await user.type(input("Password"), "s3cret-Value{Enter}");
    expect(send).toHaveBeenCalledWith({
      id: ID,
      action: "save",
      lifetime: "24-hours",
      fields: [
        { name: "EMAIL", source: "pasted", value: "person@example.com" },
        { name: "PASSWORD", source: "pasted", value: "s3cret-Value" },
      ],
    });
  });

  it("takes each field from its own source", async () => {
    const { user, send } = setup({ ...fields, sources: ["pasted", "onepassword"] });
    await user.type(input("Email"), "person@example.com");
    await user.click(screen.getByRole("combobox", { name: "Where Password comes from" }));
    await user.click(await screen.findByRole("option", { name: "1Password" }));
    await user.type(input("Password"), "op://Private/Service/password{Enter}");
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: [
          { name: "EMAIL", source: "pasted", value: "person@example.com" },
          {
            name: "PASSWORD",
            source: "onepassword",
            store: "onepassword",
            reference: "op://Private/Service/password",
            freshEachUse: false,
          },
        ],
      }),
    );
  });
});

describe("another source", () => {
  const sources = ["pasted", "onepassword", "remembered"] as const;
  const remembered = [{ id: REMEMBERED, name: "DEPLOY_TOKEN", source: "pasted" as const }];
  const choose = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole("combobox", { name: "Where Deploy token comes from" }));
    await user.click(await screen.findByRole("option", { name }));
  };

  it("is not shown when typing is the only one", () => {
    setup();
    expect(screen.queryByRole("combobox", { name: /comes from$/ })).not.toBeInTheDocument();
  });

  it("puts a picked 1Password item's address in the field, and leaves focus in the picker while it is open", async () => {
    const user = userEvent.setup();
    const send = vi.fn(async () => ({ status: "accepted" as const }));
    const entry = { id: "v", label: "Work" };
    render(
      <ThreadSecretCard
        card={{ ...card, sources }}
        answer={send}
        browse={async (step) => ({
          status: "listed",
          truncated: false,
          entries: [step.kind === "fields" ? { ...entry, reference: "op://v/i/f" } : entry],
        })}
      />,
    );
    const pick = { name: "Pick a 1Password item for Deploy token" };
    expect(screen.queryByRole("button", pick)).not.toBeInTheDocument();
    await choose(user, "1Password");
    await user.click(screen.getByRole("button", pick));
    for (const place of ["Vaults", "Work", "Work"]) {
      await user.click(await screen.findByLabelText(`Filter ${place}`));
      expect(screen.getByLabelText(`Filter ${place}`)).toHaveFocus();
      await user.click(await screen.findByRole("button", { name: "Work" }));
    }
    await waitFor(() => expect(input()).toHaveValue("op://v/i/f"));
    expect(send).not.toHaveBeenCalled();
  });

  it("is a 1Password reference, read again at each use when the person asks", async () => {
    const { user, send } = setup({ sources });
    await user.type(input(), "discarded-token");
    await choose(user, "1Password");
    expect(input()).toHaveValue("");
    expect(input()).toHaveAttribute("type", "text");
    expect(input()).toHaveAttribute("placeholder", "op://vault/item/field");
    await user.type(input(), "op://Private/Deploy/credential");
    await user.click(screen.getByRole("checkbox", { name: /read it again at each use/i }));
    await user.click(save());
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: [
          {
            name: "DEPLOY_TOKEN",
            source: "onepassword",
            store: "onepassword",
            reference: "op://Private/Deploy/credential",
            freshEachUse: true,
          },
        ],
      }),
    );
    expect(JSON.stringify(send.mock.calls)).not.toContain("discarded-token");
  });

  it("is promised nothing, since the card cannot see its value", async () => {
    const { user } = setup({ sources, remembered });
    await choose(user, "1Password");
    expect(input()).toHaveAccessibleDescription(READS);
    // Its address is not its value.
    await user.type(input(), "op://a/b/c");
    expect(input()).toHaveAccessibleDescription(READS);
    await choose(user, "Remembered");
    expect(screen.getByText(READS)).toBeInTheDocument();
    await choose(user, "Enter here");
    expect(input()).toHaveAccessibleDescription(`Token kept out of messages. ${READS}`);
  });

  it("refuses text that is not a reference, before anything is sent", async () => {
    const { user, send } = setup({ sources });
    await choose(user, "1Password");
    await user.type(input(), "private-token{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(/op:\/\//);
    expect(screen.getByRole("alert")).not.toHaveTextContent("private-token");
    expect(send).not.toHaveBeenCalled();
  });

  it("is one Octant remembers, only when the person picks it", async () => {
    const { user, send } = setup({ sources, remembered });
    expect(save()).toBeDisabled();
    await choose(user, "Remembered");
    expect(screen.queryByLabelText("Deploy token", { selector: "input" })).not.toBeInTheDocument();
    await user.click(save());
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: [{ name: "DEPLOY_TOKEN", source: "remembered", rememberedId: REMEMBERED }],
      }),
    );
  });
});

describe("how a secret card ends", () => {
  it("gives the typed value back when the host refuses, and says why", async () => {
    const { user, send } = setup({}, async () => ({
      status: "refused",
      failure: "refused-by-strict",
    }));
    await user.type(input(), "private-token{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Strict/);
    expect(input()).toHaveValue("private-token");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not resend, keep or show a value when the outcome is not known", async () => {
    const { user, send } = setup({}, async () => {
      throw new Error("private-token");
    });
    await user.type(input(), "private-token{Enter}");
    expect(await screen.findByRole("alert")).not.toHaveTextContent("private-token");
    expect(input()).toHaveValue("");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says of an answer it sent what it said before, until its emptied field is typed in again", async () => {
    const { user } = setup();
    await user.type(input(), "hunter{Enter}");
    await waitFor(() => expect(input()).toBeEnabled());
    expect(input()).toHaveValue("");
    expect(input()).toHaveAccessibleDescription(/^Token too short to hide/);
    await user.type(input(), "hunter-2");
    expect(input()).toHaveAccessibleDescription(/^Token kept out of messages/);
  });

  it("shows why the host left it open", () => {
    setup({ failure: "locked" });
    expect(screen.getByRole("alert")).toHaveTextContent(/unlock 1Password/i);
  });

  it("cannot be sent twice while it is being saved", async () => {
    let finish: (value: ThreadSecretCommandResult) => void = () => undefined;
    const { user, send } = setup({}, () => new Promise((resolve) => (finish = resolve)));
    await user.type(input(), "private-token{Enter}");
    expect(input()).toBeDisabled();
    expect(save()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Decline" })).toBeDisabled();
    finish({ status: "accepted" });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it.each([
    ["saved", "Deploy token · Saved securely"],
    ["declined", "Deploy token · Declined"],
  ] as const)("becomes one quiet row when it is %s", (state, text) => {
    setup({ state });
    expect(screen.getByRole("status")).toHaveTextContent(text);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows the host-resolved target origin on a browser-type-secret card and purpose copy for computer use", () => {
    const { rerender } = render(
      <ThreadSecretCard
        card={{
          ...card,
          delivery: "handle",
          purpose: "browser-type-secret",
          targetOrigin: "https://staging.example.com",
          defaultLifetime: "this-turn",
        }}
        answer={async () => ({ status: "accepted" })}
      />,
    );
    expect(
      screen.getByText("Octant types this only into https://staging.example.com."),
    ).toBeInTheDocument();

    rerender(
      <ThreadSecretCard
        card={{
          ...card,
          id: "00000000-0000-4000-8000-000000000099",
          delivery: "handle",
          purpose: "computer-type-secret",
          defaultLifetime: "this-turn",
        }}
        answer={async () => ({ status: "accepted" })}
      />,
    );
    expect(
      screen.getByText("Octant types this only into a password field on this Mac."),
    ).toBeInTheDocument();
  });

  it("explains environment-only delivery without claiming a file on disk", () => {
    setup({ delivery: "environment", defaultLifetime: "this-turn" });
    expect(
      screen.getByText(
        "Token kept out of messages. Octant passes it only as a variable to commands in this thread until this turn ends, with no file on disk.",
      ),
    ).toBeInTheDocument();
  });
});
