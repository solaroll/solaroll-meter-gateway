import { createPublicKey, verify, type KeyObject } from "node:crypto";

/**
 * The byte layouts of docs/METER_PROTOCOL.md (v1). The usage message must stay
 * byte-for-byte equal to `usage_message` in solaroll-contracts, because the
 * `meter` contract verifies the same signature on chain.
 */

export const METER_ID_BYTES = 32;
export const USAGE_MESSAGE_BYTES = 48;
export const COMMAND_MESSAGE_BYTES = 50;
const COMMAND_TAG = new TextEncoder().encode("SRCMD1");
const U64_MAX = (1n << 64n) - 1n;

export type PowerState = "on" | "off";

/** Thrown when an input cannot be encoded; the message says which one. */
export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProtocolError";
  }
}

/** Parses lowercase hex of an exact byte length (no 0x prefix). */
export function fromHex(hex: string, bytes: number, name: string): Uint8Array {
  if (!new RegExp(`^[0-9a-f]{${String(bytes * 2)}}$`).test(hex)) {
    throw new ProtocolError(`${name} must be ${String(bytes * 2)} lowercase hex characters`);
  }
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

/** Parses a decimal string into an unsigned 64-bit integer. */
export function parseU64(value: string, name: string): bigint {
  if (!/^(0|[1-9][0-9]{0,19})$/.test(value) || BigInt(value) > U64_MAX) {
    throw new ProtocolError(`${name} must be a decimal integer from 0 to ${U64_MAX.toString()}`);
  }
  return BigInt(value);
}

function writeU64(target: DataView, offset: number, value: bigint, name: string): void {
  if (value < 0n || value > U64_MAX) {
    throw new ProtocolError(`${name} is outside the u64 range`);
  }
  target.setBigUint64(offset, value, false);
}

function checkMeterId(meterId: Uint8Array): void {
  if (meterId.length !== METER_ID_BYTES) {
    throw new ProtocolError(`meter_id must be ${String(METER_ID_BYTES)} bytes`);
  }
}

/** `meter_id || wh || report_seq`, the 48 bytes a device signs. */
export function usageMessage(meterId: Uint8Array, wh: bigint, reportSeq: bigint): Uint8Array {
  checkMeterId(meterId);
  const message = new Uint8Array(USAGE_MESSAGE_BYTES);
  message.set(meterId, 0);
  const view = new DataView(message.buffer);
  writeU64(view, 32, wh, "wh");
  writeU64(view, 40, reportSeq, "report_seq");
  return message;
}

/** `"SRCMD1" || meter_id || state || 3 zero bytes || command_seq`, signed by the gateway. */
export function commandMessage(
  meterId: Uint8Array,
  state: PowerState,
  commandSeq: bigint,
): Uint8Array {
  checkMeterId(meterId);
  const message = new Uint8Array(COMMAND_MESSAGE_BYTES);
  message.set(COMMAND_TAG, 0);
  message.set(meterId, 6);
  message[38] = state === "on" ? 1 : 0;
  writeU64(new DataView(message.buffer), 42, commandSeq, "command_seq");
  return message;
}

// DER prefix of an Ed25519 SubjectPublicKeyInfo; the raw 32-byte key follows it.
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** A node:crypto key for a raw 32-byte ed25519 public key. */
export function ed25519PublicKey(raw: Uint8Array): KeyObject {
  if (raw.length !== 32) {
    throw new ProtocolError("an ed25519 public key must be 32 bytes");
  }
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
}

/** True when `signature` is the key's ed25519 signature of `message`. */
export function verifySignature(
  publicKey: KeyObject,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  return signature.length === 64 && verify(null, message, publicKey, signature);
}
