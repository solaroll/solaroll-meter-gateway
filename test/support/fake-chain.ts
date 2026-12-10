import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import type { Chain, ChainMeter } from "../../src/chain.js";
import { Gateway } from "../../src/gateway.js";
import { usageMessage } from "../../src/protocol.js";
import { Store } from "../../src/store.js";

/** A registered meter, its device key and an in-memory chain for gateway tests. */
export const meterId = "09".repeat(32);
export const idBytes = Buffer.from(meterId, "hex");
const device = generateKeyPairSync("ed25519");
// The last 32 bytes of the SPKI DER are the raw public key.
export const deviceKey = device.publicKey.export({ format: "der", type: "spki" }).subarray(-32);
export const GRACE = 900_000;
export const quiet = { info: () => undefined, warn: () => undefined };

export function signed(wh: bigint, seq: bigint) {
  const signature = sign(null, usageMessage(idBytes, wh, seq), device.privateKey);
  return { wh: wh.toString(), report_seq: seq.toString(), signature: signature.toString("hex") };
}

export class FakeChain implements Chain {
  meter: ChainMeter | null = { device_key: deviceKey, last_seq: 0n, credit: 10n };
  submitted: bigint[] = [];
  failNext: Error | null = null;
  reachable = true;

  getMeter() {
    return this.reachable ? Promise.resolve(this.meter) : Promise.reject(new Error("offline"));
  }

  reportUsage({ reportSeq }: { reportSeq: bigint }) {
    const failure = this.failNext;
    this.failNext = null;
    if (failure) return Promise.reject(failure);
    this.submitted.push(reportSeq);
    return Promise.resolve();
  }

  events() {
    return Promise.resolve({ events: [], cursor: "c" });
  }
}

export function setup() {
  const chain = new FakeChain();
  const store = new Store(mkdtempSync(join(tmpdir(), "solaroll-gw-")));
  const key = Keypair.random();
  return { chain, store, key, gateway: new Gateway(chain, store, key, GRACE, quiet) };
}

