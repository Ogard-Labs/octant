import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { CodeOperationApprovalClient } from "@octant/client-runtime";
import {
  decodeCodeApprovalId,
  decodeCodeOperationApprovalChallenge,
  type AndroidEmulatorRequest,
  type AppleActionRequest,
  type CodeOperationCommand,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import {
  confirmAndroidOnPhone,
  confirmCodeOperationOnPhone,
  confirmOnPhone,
  type PhoneAlert,
} from "./confirmOnPhone";

vi.mock("../security/expoBiometricAuthenticator", () => ({
  createExpoBiometricAuthenticator: (): BiometricAuthenticator => ({
    hasDeviceCredential: async () => true,
    authenticate: async () => "confirmed",
  }),
}));

const request = { kind: "open-input" } as unknown as AppleActionRequest;
const androidRequest = { kind: "open-input" } as unknown as AndroidEmulatorRequest;
const challenge = decodeCodeOperationApprovalChallenge({
  challengeId: "70000000-0000-4000-8000-000000000001",
  effectDigest: "a".repeat(64),
  contextDigest: "b".repeat(64),
  projectId: "80000000-0000-4000-8000-000000000001",
  threadId: "20000000-0000-4000-8000-000000000001",
  threadTitle: "Fix login",
  checkoutId: "30000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"c".repeat(64)}`,
  checkoutHead: { kind: "branch", name: "main", oid: "d".repeat(40) },
  message: "Allow input on iPhone 17?",
  detail: "Taps, swipes and typing on this Simulator for this thread.",
});
const approvalId = decodeCodeApprovalId("50000000-0000-4000-8000-000000000001");

const allowAuth: BiometricAuthenticator = {
  hasDeviceCredential: async () => true,
  authenticate: vi.fn(async () => "confirmed" as const),
};

function client(overrides: Partial<CodeOperationApprovalClient> = {}) {
  return {
    ask: vi.fn(async () => ({ status: "asking", challenge }) as const),
    confirm: vi.fn(async () => approvalId),
    cancel: vi.fn(async () => undefined),
    ...overrides,
  } satisfies CodeOperationApprovalClient;
}

/** An alert that presses the button with this label, or dismisses. */
function pressing(label: string | "dismiss") {
  return vi.fn<PhoneAlert>((_title, _message, buttons, options) => {
    if (label === "dismiss") options?.onDismiss?.();
    else buttons?.find((button) => button.text === label)?.onPress?.();
  });
}

describe("confirming actions on the phone", () => {
  it("asks in the computer's words, requires biometric authentication, and mints the approval on Approve once", async () => {
    const approvals = client();
    const alert = pressing("Approve once");
    const authenticate = vi.fn(async () => "confirmed" as const);
    await expect(
      confirmOnPhone(approvals, alert, { hasDeviceCredential: async () => true, authenticate })(
        request,
      ),
    ).resolves.toBe(approvalId);
    expect(approvals.ask).toHaveBeenCalledWith({ effect: { kind: "apple-action", request } });
    expect(alert).toHaveBeenCalledWith(
      "Allow input on iPhone 17?",
      "Taps, swipes and typing on this Simulator for this thread.",
      expect.anything(),
      expect.anything(),
    );
    expect(authenticate).toHaveBeenCalledOnce();
    expect(approvals.confirm).toHaveBeenCalledWith(challenge);
  });

  it("runs nothing when the person cancels or dismisses, and cancels the question", async () => {
    for (const answer of ["Cancel", "dismiss"] as const) {
      const approvals = client();
      await expect(
        confirmOnPhone(approvals, pressing(answer), allowAuth)(request),
      ).resolves.toBeUndefined();
      expect(approvals.cancel).toHaveBeenCalledWith(challenge);
      expect(approvals.confirm).not.toHaveBeenCalled();
    }
  });

  it("cancels the challenge and refuses to confirm when biometric authentication is denied or unavailable", async () => {
    const blockedCases: ReadonlyArray<BiometricAuthenticator> = [
      { hasDeviceCredential: async () => true, authenticate: async () => "denied" },
      { hasDeviceCredential: async () => false, authenticate: async () => "unavailable" },
    ];
    for (const auth of blockedCases) {
      const approvals = client();
      const alert = pressing("Approve once");
      const command = { kind: THREAD_COMMAND.checkout.rewind } as unknown as CodeOperationCommand;
      await expect(
        confirmCodeOperationOnPhone(approvals, alert, auth)(command),
      ).resolves.toBeUndefined();
      expect(approvals.confirm).not.toHaveBeenCalled();
      expect(approvals.cancel).toHaveBeenCalledWith(challenge);
      expect(alert).toHaveBeenCalledWith("Couldn't confirm this", expect.any(String), [
        { text: "OK" },
      ]);
    }
  });

  it("says why when the computer will not ask", async () => {
    const approvals = client({
      ask: vi.fn(async () => ({ status: "refused" as const, message: "Not on this device." })),
    });
    const alert = pressing("OK");
    await expect(confirmOnPhone(approvals, alert, allowAuth)(request)).resolves.toBeUndefined();
    expect(alert).toHaveBeenCalledWith("Couldn't confirm this", "Not on this device.", [
      { text: "OK" },
    ]);
  });

  it("confirms a Code operation and an Android emulator action with biometric authentication", async () => {
    const approvals = client();
    const alert = pressing("Approve once");
    const command = { kind: THREAD_COMMAND.checkout.rewind } as unknown as CodeOperationCommand;
    await expect(confirmCodeOperationOnPhone(approvals, alert, allowAuth)(command)).resolves.toBe(
      approvalId,
    );
    expect(approvals.ask).toHaveBeenCalledWith({ effect: { kind: "operation", command } });
    const scope = "example/app · feature/one · aaaaaaa";
    await confirmCodeOperationOnPhone(approvals, alert, allowAuth)(command, scope);
    expect(alert).toHaveBeenLastCalledWith(
      challenge.message,
      `${challenge.detail}\n\n${scope}`,
      expect.any(Array),
      expect.any(Object),
    );

    await expect(confirmAndroidOnPhone(approvals, alert, allowAuth)(androidRequest)).resolves.toBe(
      approvalId,
    );
    expect(approvals.ask).toHaveBeenCalledWith({
      effect: { kind: "android-action", request: androidRequest },
    });
  });
});
