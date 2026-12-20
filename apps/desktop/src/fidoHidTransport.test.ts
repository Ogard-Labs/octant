import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CTAPHID_PACKET_SIZE } from "./fidoCtapHid";
import { parseLinuxHidUevent } from "./fidoHidLinux";
import { createMacosFidoHidTransport } from "./fidoHidMacos";
import { isFidoHidReportDescriptor } from "./fidoHidTransport";

describe("FIDO HID report descriptor matching", () => {
  it("matches standard FIDO2/U2F descriptors (0xF1D0 / 0x01) and rejects keyboards and mice", () => {
    // Standard FIDO CTAPHID report descriptor (YubiKey / SoloKey / Titan):
    // Usage Page (0xF1D0): 0x06, 0xD0, 0xF1
    // Usage (0x01):        0x09, 0x01
    // Collection (App):    0xA1, 0x01 ...
    const fidoDescriptor = Uint8Array.of(
      0x06,
      0xd0,
      0xf1,
      0x09,
      0x01,
      0xa1,
      0x01,
      0x09,
      0x20,
      0x15,
      0x00,
      0x26,
      0xff,
      0x00,
      0x75,
      0x08,
      0x95,
      0x40,
      0x81,
      0x02,
      0x09,
      0x21,
      0x15,
      0x00,
      0x26,
      0xff,
      0x00,
      0x75,
      0x08,
      0x95,
      0x40,
      0x91,
      0x02,
      0xc0,
    );
    expect(isFidoHidReportDescriptor(fidoDescriptor)).toBe(true);

    // Extended 32-bit usage encoding 0xF1D00001: 0x0B, 0x01, 0x00, 0xD0, 0xF1
    const extendedFido = Uint8Array.of(0x0b, 0x01, 0x00, 0xd0, 0xf1, 0xa1, 0x01, 0xc0);
    expect(isFidoHidReportDescriptor(extendedFido)).toBe(true);

    // Generic Desktop Keyboard (Usage Page 0x01, Usage 0x06): must NOT match.
    const keyboard = Uint8Array.of(0x05, 0x01, 0x09, 0x06, 0xa1, 0x01, 0xc0);
    expect(isFidoHidReportDescriptor(keyboard)).toBe(false);

    // Generic Desktop Mouse (Usage Page 0x01, Usage 0x02): must NOT match.
    const mouse = Uint8Array.of(0x05, 0x01, 0x09, 0x02, 0xa1, 0x01, 0xc0);
    expect(isFidoHidReportDescriptor(mouse)).toBe(false);
  });

  it("parses Linux hidraw uevent metadata", () => {
    expect(
      parseLinuxHidUevent(
        "DRIVER=hid-generic\nHID_ID=0003:00001050:00000407\nHID_NAME=Yubico YubiKey OTP+FIDO+CCID\n",
      ),
    ).toEqual({
      product: "Yubico YubiKey OTP+FIDO+CCID",
      vendorId: 0x1050,
      productId: 0x0407,
    });
  });
});

describe("macOS FIDO HID transport protocol", () => {
  it("enumerates attached devices, opens a channel, exchanges 64-byte reports, and shuts down cleanly", async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const fakeChild = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      exitCode: null as number | null,
      killed: false,
      kill: () => {
        fakeChild.killed = true;
        fakeChild.emit("exit", 0, null);
        return true;
      },
    });

    const receivedCommands: Array<Record<string, unknown>> = [];
    stdin.setEncoding("utf8");
    stdin.on("data", (chunk: string) => {
      for (const line of chunk.split("\n")) {
        if (line.trim() === "") continue;
        const cmd = JSON.parse(line) as Record<string, unknown>;
        receivedCommands.push(cmd);
        if (cmd.type === "open" || cmd.type === "write" || cmd.type === "close") {
          stdout.write(`${JSON.stringify({ type: "result", id: cmd.id, ok: true })}\n`);
        }
        if (cmd.type === "write") {
          const reply = new Uint8Array(CTAPHID_PACKET_SIZE).fill(0xab);
          stdout.write(
            `${JSON.stringify({
              type: "report",
              deviceId: cmd.deviceId,
              data: Buffer.from(reply).toString("base64"),
            })}\n`,
          );
        }
        if (cmd.type === "quit") {
          fakeChild.exitCode = 0;
          fakeChild.emit("exit", 0, null);
        }
      }
    });

    const factory = createMacosFidoHidTransport({
      helperPath: "/fake/octant-fido-helper",
      spawnProcess: () => fakeChild as unknown as ChildProcess,
    });

    const sessionPromise = factory();
    stdout.write(
      `${JSON.stringify({
        type: "attached",
        deviceId: "1",
        product: "YubiKey 5C",
        vendorId: 0x1050,
        productId: 0x0407,
      })}\n`,
    );
    stdout.write('{"type":"ready"}\n');

    const session = await sessionPromise;
    expect(session.devices()).toEqual([
      { deviceId: "1", product: "YubiKey 5C", vendorId: 0x1050, productId: 0x0407 },
    ]);

    const opened = await session.open("1");
    expect(opened.status).toBe("open");
    if (opened.status !== "open") return;

    const outbound = new Uint8Array(CTAPHID_PACKET_SIZE).fill(0x11);
    await opened.channel.writeReport(outbound);
    const inbound = await opened.channel.readReport();
    expect(inbound.byteLength).toBe(CTAPHID_PACKET_SIZE);
    expect(inbound[0]).toBe(0xab);

    await opened.channel.close();
    await session.close();
    expect(receivedCommands.map((c) => c.type)).toEqual(["open", "write", "close", "quit"]);
  });
});
