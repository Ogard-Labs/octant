import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { HubAdministrationBridge, HubAdministrationOperation } from "../shell/hostBridge";
import { PhoneNotificationDevices, PhoneNotificationSettings } from "./PhoneNotificationSettings";

const off = {
  enabled: false,
  environment: "production",
  ios: "not-stored",
  android: "not-stored",
};

/** Phones hear from this computer: the switch is on and a service sends. */
const sending = { ...off, enabled: true, route: "service", service: "https://octant.example" };

function makeHub(
  responses: Partial<
    Record<HubAdministrationOperation, { readonly status: number; readonly body: unknown }>
  >,
) {
  const calls: Array<{ readonly operation: HubAdministrationOperation; readonly body: unknown }> =
    [];
  const hub: HubAdministrationBridge = {
    hubAdministrationRequest: async (operation, body) => {
      calls.push({ operation, body });
      return (
        responses[operation] ?? {
          status: 200,
          body: { pushSender: off },
        }
      );
    },
  };
  return { hub, calls };
}

describe("PhoneNotificationSettings", () => {
  const blocked = {
    audience: "off",
    pilotRequired: true,
    pilotSize: null,
    registrations: { ios: 0, android: 0, lastFailed: 0 },
  };

  it("shows the running host's audience independently of its switch without sending or changing anything", async () => {
    const { hub, calls } = makeHub({
      "push-sender-status": { status: 200, body: { pushSender: off, readiness: blocked } },
    });
    const { container } = render(<PhoneNotificationSettings hub={hub} />);
    expect(
      await screen.findByText(
        /sends to no phones right now\. Only a trial group of phones may get them\. No phone is set up to receive them yet\./,
      ),
    ).toBeTruthy();
    // The host's own term for a trial group is not a word a person knows.
    expect(container.textContent).not.toMatch(/pilot/i);
    expect(calls.map((call) => call.operation)).toEqual(["push-sender-status"]);
  });

  it("separates pilot size from selected registrations and never echoes device details", async () => {
    const readiness = {
      ...blocked,
      audience: "pilot",
      pilotSize: 4,
      registrations: { ios: 2, android: 1, lastFailed: 1 },
      deviceIds: ["private-device"],
    };
    const { hub } = makeHub({
      "push-sender-status": { status: 200, body: { pushSender: sending, readiness } },
    });
    const { container } = render(<PhoneNotificationSettings hub={hub} />);
    expect(
      await screen.findByText(/Trial group of 4 phones\. 3 phones are set up to receive them/),
    ).toBeTruthy();
    expect(container.textContent).toContain("(2 iOS, 1 Android). The last try failed on 1 phone.");
    expect(container.textContent).not.toContain("private-device");
  });

  it.each([
    [{ ...blocked, audience: "invalid" }, "not valid, so nothing is sent."],
    [
      { ...blocked, audience: "on", pilotRequired: false },
      "Every phone you pair can get them. No phone is set up to receive them yet.",
    ],
    [{ ...blocked, registrations: null }, "How many are set up to receive them is not known."],
    [
      { ...blocked, registrations: { ios: -1, android: 2, lastFailed: 0 } },
      "How many are set up to receive them is not known.",
    ],
    [
      { ...blocked, registrations: { ios: 1, android: 0, lastFailed: 0 } },
      "Octant cannot tell which phones get them right now.",
    ],
    [{ ...blocked, audience: "on" }, "Octant cannot tell which phones get them right now."],
    [
      { ...blocked, audience: "pilot", pilotSize: 0 },
      "Octant cannot tell which phones get them right now.",
    ],
    [undefined, "Octant cannot tell which phones get them right now."],
  ] as const)("handles incomplete or restricted audience data %#", async (readiness, expected) => {
    const { hub } = makeHub({
      "push-sender-status": { status: 200, body: { pushSender: sending, readiness } },
    });
    render(<PhoneNotificationSettings hub={hub} />);
    expect(await screen.findByText(expected, { exact: false })).toBeTruthy();
    expect(
      screen.getByRole("switch", { name: "Phone notifications" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it.each([
    [{}, "This computer sends nothing while Send to paired phones is off."],
    [
      { enabled: true },
      "This computer sends nothing until you add an Apple push key or a Google service account.",
    ],
    [{ enabled: true, ios: "stored" }, "Every iPhone you pair can get them."],
    [{ enabled: true, android: "stored" }, "Every Android phone you pair can get them."],
    [{ enabled: true, ios: "stored", android: "stored" }, "Every phone you pair can get them."],
  ])(
    "says who receives them only while this computer can send, and always the counts %#",
    async (change, who) => {
      const readiness = {
        audience: "on",
        pilotRequired: false,
        pilotSize: null,
        registrations: { ios: 2, android: 1, lastFailed: 0 },
      };
      const { hub } = makeHub({
        "push-sender-status": {
          status: 200,
          body: { pushSender: { ...off, ...change }, readiness },
        },
      });
      render(<PhoneNotificationSettings hub={hub} />);
      expect(
        await screen.findByText(`${who} 3 phones are set up to receive them (2 iOS, 1 Android).`),
      ).toBeVisible();
    },
  );

  it("drops the previous audience when the status refresh fails", async () => {
    const { hub } = makeHub({
      "push-sender-status": { status: 200, body: { pushSender: off, readiness: blocked } },
    });
    const view = render(<PhoneNotificationSettings hub={hub} />);
    expect(await screen.findByText(/sends to no phones right now/)).toBeTruthy();
    const failed = makeHub({ "push-sender-status": { status: 503, body: {} } });
    view.rerender(<PhoneNotificationSettings hub={failed.hub} />);
    expect(await screen.findByText(/settings could not be read/)).toBeTruthy();
    expect(screen.queryByText(/sends to no phones right now/)).toBeNull();
  });

  it("starts off on any host, turns on direct sending, and shows only whether credentials are stored", async () => {
    const user = userEvent.setup();
    const { hub, calls } = makeHub({
      "push-sender-status": { status: 200, body: { pushSender: { ...off, ios: "stored" } } },
      "direct-push": { status: 200, body: { status: "changed" } },
      "direct-push-credential-remove": { status: 200, body: { status: "changed" } },
    });
    render(<PhoneNotificationSettings hub={hub} />);

    const toggle = await screen.findByRole("switch", { name: "Phone notifications" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/^Stored: the \.p8 key/)).toBeTruthy();
    expect(screen.getByText(/^Not stored: the service-account JSON/)).toBeTruthy();

    await user.click(toggle);
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "direct-push")?.body).toEqual({
        enabled: true,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(
        calls.find((call) => call.operation === "direct-push-credential-remove")?.body,
      ).toEqual({ platform: "ios" }),
    );
  });

  const throughService = {
    ...off,
    enabled: true,
    route: "service",
    service: "https://connect.example",
    builtInService: "https://octant.example",
  };

  /** Opens "Send through" and picks one of its choices. */
  async function sendThrough(user: ReturnType<typeof userEvent.setup>, choice: string | RegExp) {
    await user.click(await screen.findByRole("combobox", { name: "Send through" }));
    await user.click(await screen.findByRole("option", { name: choice }));
  }

  it("asks for no key while a service sends, and says what the service can see", async () => {
    const user = userEvent.setup();
    const { hub, calls } = makeHub({
      "push-sender-status": { status: 200, body: { pushSender: throughService } },
      "push-sender-route": { status: 200, body: { status: "changed" } },
    });
    render(<PhoneNotificationSettings hub={hub} />);
    const choice = await screen.findByRole("combobox", { name: "Send through" });
    expect(choice.textContent).toContain("connect.example");
    expect(screen.getByText(/encrypted for your phone/)).toBeTruthy();
    expect(screen.queryByText("Apple push key")).toBeNull();
    expect(screen.queryByText("Google service account")).toBeNull();
    expect(screen.queryByText("Development build")).toBeNull();

    await sendThrough(user, "Octant's service");
    await waitFor(() =>
      expect(calls.filter((call) => call.operation === "push-sender-route")).toEqual([
        { operation: "push-sender-route", body: { route: "service" } },
      ]),
    );
    expect(await screen.findByText("Notifications now go through Octant's service.")).toBeTruthy();
    await sendThrough(user, "Your own keys");
    await waitFor(() =>
      expect(calls.filter((call) => call.operation === "push-sender-route").at(-1)?.body).toEqual({
        route: "own-key",
      }),
    );
  });

  it("leaves nothing to choose with the service Octant comes with, and keeps the other ways under Advanced", async () => {
    const status = (change: object) => ({
      status: 200,
      body: { pushSender: { ...throughService, ...change } },
    });
    const { hub } = makeHub({
      "push-sender-status": status({ service: throughService.builtInService }),
    });
    const { container, unmount } = render(<PhoneNotificationSettings hub={hub} />);
    expect(
      await screen.findByText(/Notifications go through octant.example, which can't read the text/),
    ).toBeVisible();
    const fold = () => container.querySelector("details.setfold") as HTMLDetailsElement;
    expect(fold().open).toBe(false);
    expect(fold().querySelector("summary")?.textContent).toBe("Advanced");
    expect(fold()).toContainElement(
      screen.getByRole("combobox", { name: "Send through", hidden: true }),
    );
    expect(fold().textContent).toContain("reach only an app you built and signed yourself");
    unmount();

    const own = makeHub({ "push-sender-status": status({ route: "own-key" }) });
    const again = render(<PhoneNotificationSettings hub={own.hub} />);
    expect(await screen.findByText("Sent with your own keys")).toBeVisible();
    const folded = again.container.querySelector("details.setfold");
    expect(folded).toContainElement(screen.getByText("Apple push key"));
    expect(screen.queryByText(/They go through/)).toBeNull();
  });

  it("offers no service of Octant's where it comes with none, and the server the person is signed in to", async () => {
    const user = userEvent.setup();
    const responses: Parameters<typeof makeHub>[0] = {
      "push-sender-status": { status: 200, body: { pushSender: off } },
      "connect-status": { status: 200, body: { address: "https://connect.example" } },
      "push-sender-route": {
        status: 503,
        body: { status: "refused", reason: "service-unreachable" },
      },
    };
    const { hub, calls } = makeHub(responses);
    render(<PhoneNotificationSettings hub={hub} />);
    // A computer that sends with its own keys still shows where they go.
    expect(await screen.findByText("Apple push key")).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: "Send through" }));
    expect(screen.queryByRole("option", { name: "Octant's service" })).toBeNull();
    await user.click(await screen.findByRole("option", { name: "Octant Connect server…" }));

    const address = (await screen.findByLabelText("Address")) as HTMLInputElement;
    await waitFor(() => expect(address.value).toBe("https://connect.example"));
    const use = screen.getByRole("button", { name: "Use this server" }) as HTMLButtonElement;
    for (const refused of ["http://connect.example", "https://connect.example/somewhere", " "]) {
      await user.clear(address);
      await user.type(address, refused);
      expect(use.disabled, refused).toBe(true);
    }
    await user.clear(address);
    await user.type(address, "connect.example/");
    await user.click(use);
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "push-sender-route")?.body).toEqual({
        route: "service",
        address: "https://connect.example",
      }),
    );
    // The form stays, with what was typed and why it was refused.
    expect(await screen.findByText(/No notification service answered/)).toBeTruthy();
    expect(address.value).toBe("connect.example/");
  });

  it("sends a Google service account once, clears the field before the reply, and shows a refusal plainly", async () => {
    const user = userEvent.setup();
    const { hub, calls } = makeHub({
      "push-sender-status": { status: 200, body: { pushSender: off } },
      "direct-push-credential": {
        status: 409,
        body: { status: "refused", reason: "invalid-credential" },
      },
    });
    render(<PhoneNotificationSettings hub={hub} />);

    await user.click(await screen.findByRole("button", { name: "Add account…" }));
    const field = await screen.findByLabelText("Service account (JSON)");
    await user.type(field, "bad-account");
    await user.click(screen.getByRole("button", { name: "Store service account" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "direct-push-credential")?.body).toEqual({
        platform: "android",
        serviceAccount: "bad-account",
      }),
    );
    expect((field as HTMLTextAreaElement).value).toBe("");
    expect(await screen.findByText(/not a key Apple or Google issues/)).toBeTruthy();
  });

  it("says where to set phone notifications up when a browser, which cannot, shows the page", () => {
    render(<PhoneNotificationSettings />);
    expect(
      screen.getByText(
        "To set up phone notifications, open this page in the Octant app on the computer that runs your threads.",
      ),
    ).toBeTruthy();
  });

  it("starts the Apple key form with the Octant app's bundle ID and hints, without refusing, when an extension's ID is entered", async () => {
    const user = userEvent.setup();
    const { hub } = makeHub({ "push-sender-status": { status: 200, body: { pushSender: off } } });
    render(<PhoneNotificationSettings hub={hub} />);

    await user.click(await screen.findByRole("button", { name: "Add key…" }));
    const bundle = (await screen.findByLabelText("Bundle ID")) as HTMLInputElement;
    expect(bundle.value).toBe("app.octant.mobile");
    expect(screen.queryByText(/not an extension's/)).toBeNull();

    await user.clear(bundle);
    await user.type(bundle, "app.octant.mobile.notification-service");
    expect(screen.getByText(/Use the app's own Bundle ID, not an extension's/)).toBeTruthy();
    expect(bundle.value).toBe("app.octant.mobile.notification-service");
  });
});

describe("PhoneNotificationDevices", () => {
  const deviceId = "22222222-2222-4222-8222-222222222222";
  const failed = {
    devices: [
      {
        deviceId,
        label: "Ada's phone",
        platform: "ios",
        lastOutcome: "failed",
        lastFailureCategory: "apns-wrong-environment",
        lastAt: "2026-12-13T08:00:00.000Z",
      },
    ],
  };

  it("tells the person to turn Development build off when the last notification failed for the wrong environment", async () => {
    const { hub } = makeHub({ "push-sender-deliveries": { status: 200, body: failed } });
    render(<PhoneNotificationDevices hub={hub} />);
    expect(await screen.findByText("Ada's phone")).toBeTruthy();
    expect(screen.getByText(/turn Development build off/)).toBeTruthy();
  });

  it("stops one device's notifications and sends it a test, showing the host's answer", async () => {
    const user = userEvent.setup();
    const { hub, calls } = makeHub({
      "push-sender-deliveries": { status: 200, body: failed },
      "push-sender-device-stop": { status: 200, body: { result: "cleared" } },
      "push-sender-test": {
        status: 200,
        body: { outcome: "failed", failureCategory: "apns-wrong-topic" },
      },
    });
    render(<PhoneNotificationDevices hub={hub} />);
    await user.click(
      await screen.findByRole("button", { name: "Send test notification to Ada's phone" }),
    );
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "push-sender-test")?.body).toEqual({
        deviceId,
      }),
    );
    expect(await screen.findByText(/not this app's/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Stop notifications for Ada's phone" }));
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "push-sender-device-stop")?.body).toEqual({
        deviceId,
      }),
    );
  });

  it("shows the fallback sentence when the host answers a test with an outcome it does not know", async () => {
    const user = userEvent.setup();
    const { hub } = makeHub({
      "push-sender-deliveries": { status: 200, body: failed },
      "push-sender-test": { status: 200, body: { outcome: "queued-for-later" } },
    });
    render(<PhoneNotificationDevices hub={hub} />);
    await user.click(
      await screen.findByRole("button", { name: "Send test notification to Ada's phone" }),
    );
    expect(await screen.findByText("Octant could not send the test notification.")).toBeTruthy();
  });

  it("draws each phone as a device row and says a test's answer in that row's own line, announced", async () => {
    const user = userEvent.setup();
    const { hub } = makeHub({
      "push-sender-deliveries": { status: 200, body: failed },
      "push-sender-test": { status: 200, body: { outcome: "delivered" } },
    });
    render(<PhoneNotificationDevices hub={hub} />);
    const list = await screen.findByRole("list", { name: "Phones receiving notifications" });
    const [row] = within(list).getAllByRole("listitem");
    expect(row).toBeDefined();
    if (row === undefined) return;
    const status = within(row).getByRole("status");
    expect(status.textContent).toBe("");

    await user.click(
      within(row).getByRole("button", { name: "Send test notification to Ada's phone" }),
    );

    await waitFor(() =>
      expect(status.textContent).toBe("Test notification sent. It should arrive in a moment."),
    );
    expect(row.querySelector(".device-row__detail")?.contains(status)).toBe(true);
  });

  it("keeps a test's answer, naming the phone, when the phone leaves the list because its registration was gone", async () => {
    const user = userEvent.setup();
    const responses: Parameters<typeof makeHub>[0] = {
      "push-sender-deliveries": { status: 200, body: failed },
      "push-sender-test": { status: 200, body: { outcome: "destination-gone" } },
    };
    const { hub } = makeHub(responses);
    const { container } = render(<PhoneNotificationDevices hub={hub} />);
    const send = await screen.findByRole("button", {
      name: "Send test notification to Ada's phone",
    });
    // Present and empty before the answer, so a screen reader announces it.
    const departedLine = container.querySelector("p.settings-state--live");
    expect(departedLine?.getAttribute("role")).toBe("status");
    expect(departedLine?.textContent).toBe("");
    // The host drops a registration it finds gone before it answers, so the
    // list read after the test no longer has this phone.
    responses["push-sender-deliveries"] = { status: 200, body: { devices: [] } };
    await user.click(send);

    expect(await screen.findByText(/No phone receives notifications/)).toBeTruthy();
    expect(departedLine?.isConnected).toBe(true);
    expect(departedLine?.textContent).toBe(
      "Ada's phone: This phone no longer has a notification registration on this computer. Turn notifications on again on the phone.",
    );
  });

  it("lists nothing when no device receives notifications", async () => {
    const { hub } = makeHub({ "push-sender-deliveries": { status: 200, body: { devices: [] } } });
    render(<PhoneNotificationDevices hub={hub} />);
    expect(await screen.findByText(/No phone receives notifications/)).toBeTruthy();
  });
});
