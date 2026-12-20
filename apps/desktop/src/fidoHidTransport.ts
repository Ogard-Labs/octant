/**
 * Cross-platform USB HID FIDO (`0xF1D0` / `0x01`) transport contract and
 * HID Report Descriptor matcher.
 */
import type { CtapHidReportChannel } from "./fidoCtapHid";

export const FIDO_HID_USAGE_PAGE = 0xf1d0;
export const FIDO_HID_USAGE = 0x01;

export interface FidoHidDeviceInfo {
  readonly deviceId: string;
  readonly product: string;
  readonly vendorId: number;
  readonly productId: number;
}

export type FidoHidOpenResult =
  | { readonly status: "open"; readonly channel: CtapHidReportChannel }
  | { readonly status: "permission-denied" }
  | { readonly status: "unavailable"; readonly reason: string };

/**
 * Active FIDO HID enumeration session for one WebAuthn ceremony.
 * Created on demand when a ceremony begins and closed immediately when it ends.
 */
export interface FidoHidTransportSession {
  readonly devices: () => ReadonlyArray<FidoHidDeviceInfo>;
  readonly onDeviceAttached: (listener: (device: FidoHidDeviceInfo) => void) => () => void;
  readonly onDeviceDetached: (listener: (deviceId: string) => void) => () => void;
  readonly open: (deviceId: string) => Promise<FidoHidOpenResult>;
  readonly close: () => Promise<void>;
}

export type FidoHidTransportFactory = () => Promise<FidoHidTransportSession>;

/**
 * Inspect a raw USB HID report descriptor and report whether it declares the
 * FIDO Alliance CTAPHID usage page (`0xF1D0`) and usage (`0x01`).
 *
 * Follows the USB HID 1.11 Short/Long Item encoding (§6.2.2.2):
 * - Global Usage Page item: tag `0x0`, type `0x1` (`0x04`..`0x07`)
 * - Local Usage item: tag `0x0`, type `0x2` (`0x08`..`0x0B`)
 * - Main Collection item: tag `0xA`, type `0x0` (`0xA0`..`0xA3`)
 */
export function isFidoHidReportDescriptor(descriptor: Uint8Array): boolean {
  let offset = 0;
  let usagePage = -1;
  let usage = -1;
  let foundFido = false;

  while (offset < descriptor.byteLength) {
    const prefix = descriptor[offset] ?? 0;
    offset += 1;

    // Long item marker (0xFE): 1 byte data size, 1 byte tag, then data bytes.
    if (prefix === 0xfe) {
      if (offset + 2 > descriptor.byteLength) break;
      const dataSize = descriptor[offset] ?? 0;
      offset += 2 + dataSize;
      continue;
    }

    const sizeCode = prefix & 0x03;
    const dataSize = sizeCode === 3 ? 4 : sizeCode;
    const itemType = (prefix >>> 2) & 0x03;
    const itemTag = (prefix >>> 4) & 0x0f;
    if (offset + dataSize > descriptor.byteLength) break;

    let value = 0;
    for (let i = 0; i < dataSize; i += 1) {
      value |= (descriptor[offset + i] ?? 0) << (8 * i);
    }
    value = value >>> 0;
    offset += dataSize;

    if (itemType === 1 && itemTag === 0) {
      // Global Usage Page
      usagePage = value;
    } else if (itemType === 2 && itemTag === 0) {
      // Local Usage (extended 32-bit usage encodes page in upper 16 bits)
      if (dataSize === 4) {
        const extendedPage = (value >>> 16) & 0xffff;
        const extendedUsage = value & 0xffff;
        if (extendedPage === FIDO_HID_USAGE_PAGE && extendedUsage === FIDO_HID_USAGE) {
          foundFido = true;
        }
      } else {
        usage = value;
        if (usagePage === FIDO_HID_USAGE_PAGE && usage === FIDO_HID_USAGE) {
          foundFido = true;
        }
      }
    } else if (itemType === 0) {
      // Main item resets local state; check first in case usage preceded collection.
      if (usagePage === FIDO_HID_USAGE_PAGE && usage === FIDO_HID_USAGE) {
        foundFido = true;
      }
      usage = -1;
    }
  }

  return foundFido;
}
