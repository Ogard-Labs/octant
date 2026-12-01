// What an owner device shows about each computer's owner devices, whichever
// client it is (the phone app or a browser): who each computer lists, whether
// it asks each of them to unlock, and the one change an owner device makes.
// The protocol is in hubOwnerClient.

import {
  describeOwnerRefusal,
  type OwnerActionResult,
  type OwnerDevice,
  type OwnerDevicesClient,
} from "./hubOwnerClient";

/** A computer on the hub whose owner devices this device reads, with the client that reaches it. */
export interface OwnerDevicesHost {
  readonly memberId: string;
  readonly name: string;
  readonly client: OwnerDevicesClient;
}

export interface OwnerDevicesReading {
  readonly computers: ReadonlyArray<{
    readonly memberId: string;
    readonly name: string;
    readonly owners: ReadonlyArray<OwnerDevice>;
  }>;
  /** Computers that did not answer, so the person knows the list may be short. */
  readonly unanswered: ReadonlyArray<string>;
  /** Computers that answered with a refusal, each with the reason in plain words. */
  readonly refused: ReadonlyArray<{ readonly name: string; readonly message: string }>;
}

export async function readOwnerDevices(
  hosts: ReadonlyArray<OwnerDevicesHost>,
): Promise<OwnerDevicesReading> {
  const answers = await Promise.all(
    hosts.map(async (host) => ({ host, answer: await host.client.owners() })),
  );
  return {
    computers: answers.flatMap(({ host, answer }) =>
      answer.status === "read"
        ? [{ memberId: host.memberId, name: host.name, owners: answer.owners }]
        : [],
    ),
    unanswered: answers
      .filter(({ answer }) => answer.status === "unreachable")
      .map(({ host }) => host.name),
    refused: answers.flatMap(({ host, answer }) =>
      answer.status === "refused"
        ? [{ name: host.name, message: describeOwnerRefusal(answer.kind) }]
        : [],
    ),
  };
}

/** What the person is told once a computer took the change. */
export function ownerUnlockRequirementDone(input: {
  readonly owner: string;
  readonly computer: string;
  readonly required: boolean;
}): string {
  return input.required
    ? `${input.owner} now unlocks for each action on ${input.computer}.`
    : `${input.owner} now acts as you on ${input.computer}, with no unlock.`;
}

/** Sets the requirement for one owner device on one computer; the person unlocks first. */
export function setOwnerUnlockRequirement(
  host: OwnerDevicesHost,
  owner: Pick<OwnerDevice, "memberId">,
  required: boolean,
): Promise<OwnerActionResult> {
  return host.client.setOwnerRequiresUnlock(owner.memberId, required);
}
