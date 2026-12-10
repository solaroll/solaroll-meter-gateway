import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  COMMAND_MESSAGE_BYTES,
  ProtocolError,
  commandMessage,
  ed25519PublicKey,
  fromHex,
  parseU64,
  usageMessage,
  verifySignature,
} from "../src/protocol.js";

const meterId = new Uint8Array(32).fill(7);

function rawPublicKey(key: KeyObject): Uint8Array {
  // The last 32 bytes of the SPKI DER encoding are the raw key.
  return Uint8Array.from(key.export({ format: "der", type: "spki" }).subarray(-32));
}

describe("usageMessage", () => {
  it("matches the contract's layout: id, then big-endian wh and report_seq", () => {
    // Same vector as `usage_message_is_id_then_big_endian_wh_and_sequence` in solaroll-contracts.
    const message = usageMessage(meterId, 0x0102n, 0x0a0bn);

    expect(message).toHaveLength(48);
    expect(message[0]).toBe(7);
    expect(message[31]).toBe(7);
    expect(message[38]).toBe(0x01);
    expect(message[39]).toBe(0x02);
    expect(message[46]).toBe(0x0a);
    expect(message[47]).toBe(0x0b);
  });

  it("refuses values outside u64 and a short meter id", () => {
    expect(() => usageMessage(meterId, -1n, 1n)).toThrow(ProtocolError);
    expect(() => usageMessage(meterId, 1n, 1n << 64n)).toThrow(ProtocolError);
    expect(() => usageMessage(new Uint8Array(31), 1n, 1n)).toThrow(ProtocolError);
  });
});

describe("commandMessage", () => {
  it("is the tag, id, state byte, padding and big-endian sequence", () => {
    const message = commandMessage(meterId, "on", 7n);

    expect(message).toHaveLength(COMMAND_MESSAGE_BYTES);
    expect(new TextDecoder().decode(message.subarray(0, 6))).toBe("SRCMD1");
    expect(message.subarray(6, 38)).toEqual(meterId);
    expect(message[38]).toBe(1);
    expect(Array.from(message.subarray(39, 42))).toEqual([0, 0, 0]);
    expect(message[49]).toBe(7);
    expect(commandMessage(meterId, "off", 7n)[38]).toBe(0);
  });
});

describe("signatures", () => {
  it("accepts the device's signature and refuses a changed report or another key", () => {
    const device = generateKeyPairSync("ed25519");
    const other = generateKeyPairSync("ed25519");
    const message = usageMessage(meterId, 1500n, 42n);
    const signature = Uint8Array.from(sign(null, message, device.privateKey));
    const key = ed25519PublicKey(rawPublicKey(device.publicKey));

    expect(verifySignature(key, message, signature)).toBe(true);
    expect(verifySignature(key, usageMessage(meterId, 1501n, 42n), signature)).toBe(false);
    expect(
      verifySignature(ed25519PublicKey(rawPublicKey(other.publicKey)), message, signature),
    ).toBe(false);
    expect(verifySignature(key, message, signature.subarray(0, 63))).toBe(false);
  });
});

describe("parsing", () => {
  it("reads exact-length lowercase hex only", () => {
    expect(fromHex("ab".repeat(32), 32, "meter_id")).toHaveLength(32);
    expect(() => fromHex("AB".repeat(32), 32, "meter_id")).toThrow(/lowercase hex/);
    expect(() => fromHex("ab", 32, "meter_id")).toThrow(ProtocolError);
  });

  it("reads u64 decimal strings, refusing signs, leading zeros and overflow", () => {
    expect(parseU64("18446744073709551615", "wh")).toBe((1n << 64n) - 1n);
    expect(parseU64("0", "wh")).toBe(0n);
    expect(() => parseU64("18446744073709551616", "wh")).toThrow(ProtocolError);
    expect(() => parseU64("-1", "wh")).toThrow(ProtocolError);
    expect(() => parseU64("01", "wh")).toThrow(ProtocolError);
    expect(() => parseU64("1.5", "wh")).toThrow(ProtocolError);
  });
});
