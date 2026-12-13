import { makePiDriver, type PiDriverOptions } from "./piDriver";

export interface OhMyPiDriverOptions extends Omit<PiDriverOptions, "piHome" | "ohMyPi"> {
  readonly managedHome: string;
  readonly supportedVersion: string;
}

/** Session ownership, approvals and usage are shared. The launch and wire dialect stay distinct. */
export function makeOhMyPiDriver({
  managedHome,
  supportedVersion,
  ...options
}: OhMyPiDriverOptions) {
  return makePiDriver({ ...options, piHome: managedHome, ohMyPi: { supportedVersion } });
}
