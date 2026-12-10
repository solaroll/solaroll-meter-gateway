import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { RejectedError, type Chain, type ChainMeter } from "../src/chain.js";
import { Gateway, GatewayError } from "../src/gateway.js";
import { commandMessage, ed25519PublicKey, usageMessage, verifySignature } from "../src/protocol.js";
import { Store } from "../src/store.js";

const meterId = "09".repeat(32);
const idBytes = Buffer.from(meterId, "hex");
const device = generateKeyPairSync("ed25519");
// The last 32 bytes of the SPKI DER are the raw public key.
const deviceKey = device.publicKey.export({ format: "der", type: "spki" }).subarray(-32);
const GRACE = 900_000;
const quiet = { info: () => undefined, warn: () => undefined };

function signed(wh: bigint, seq: bigint) {
  const signature = sign(null, usageMessage(idBytes, wh, seq), device.privateKey);
  return { wh: wh.toString(), report_seq: seq.toString(), signature: signature.toString("hex") };
}

class FakeChain implements Chain {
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

function setup() {
  const chain = new FakeChain();
  const store = new Store(mkdtempSync(join(tmpdir(), "solaroll-gw-")));
  const key = Keypair.random();
  return { chain, store, key, gateway: new Gateway(chain, store, key, GRACE, quiet) };
}

async function refused(work: Promise<unknown>): Promise<GatewayError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof GatewayError) return error;
    throw error;
  }
  throw new Error("expected a GatewayError");
}

describe("acceptUsage", () => {
  it("queues a report the device signed", async () => {
    const { gateway, store } = setup();
    await gateway.acceptUsage(meterId, signed(1500n, 1n));
    expect(store.get(meterId)?.queue).toHaveLength(1);
    expect(store.get(meterId)?.last_seq).toBe("1");
  });

  it("refuses a report whose numbers were changed after signing", async () => {
    const { gateway } = setup();
    const report = { ...signed(1n, 1n), wh: "1000" };
    expect((await refused(gateway.acceptUsage(meterId, report))).code).toBe("BAD_SIGNATURE");
  });

  it("refuses a replayed report and says the last sequence", async () => {
    const { gateway, chain } = setup();
    chain.meter = { device_key: deviceKey, last_seq: 4n, credit: 10n };
    const error = await refused(gateway.acceptUsage(meterId, signed(5n, 4n)));
    expect(error.code).toBe("REPLAYED_REPORT");
    expect(error.lastSeq).toBe("4");
  });

  it("answers NOT_FOUND for an unregistered meter and UPSTREAM_UNAVAILABLE when offline", async () => {
    const { gateway, chain } = setup();
    chain.meter = null;
    expect((await refused(gateway.acceptUsage(meterId, signed(1n, 1n)))).code).toBe("NOT_FOUND");
    chain.reachable = false;
    expect((await refused(gateway.acceptUsage(meterId, signed(1n, 1n)))).code).toBe(
      "UPSTREAM_UNAVAILABLE",
    );
  });
});

describe("submitQueued", () => {
  it("submits in order and keeps a report the network did not take", async () => {
    const { gateway, chain, store } = setup();
    for (const seq of [1n, 2n, 3n]) await gateway.acceptUsage(meterId, signed(10n, seq));

    chain.failNext = new Error("timeout");
    await gateway.submitQueued();
    expect(chain.submitted).toEqual([]);
    expect(store.get(meterId)?.queue).toHaveLength(3);

    await gateway.submitQueued();
    expect(chain.submitted).toEqual([1n, 2n, 3n]);
    expect(store.get(meterId)?.queue).toEqual([]);
  });

  it("drops a report the chain rejected", async () => {
    const { gateway, chain, store } = setup();
    await gateway.acceptUsage(meterId, signed(10n, 1n));
    await gateway.acceptUsage(meterId, signed(10n, 2n));
    chain.failNext = new RejectedError(7, "replayed");
    await gateway.submitQueued();
    expect(chain.submitted).toEqual([2n]);
    expect(store.get(meterId)?.queue).toEqual([]);
  });
});

describe("commands", () => {
  async function current(gateway: Gateway, key: Keypair) {
    const command = await gateway.command(meterId);
    const message = commandMessage(idBytes, command.state, BigInt(command.command_seq));
    const valid = verifySignature(
      ed25519PublicKey(key.rawPublicKey()),
      message,
      Buffer.from(command.signature, "hex"),
    );
    expect(valid).toBe(true);
    return command;
  }

  it("starts on when the meter has credit, off when it has none", async () => {
    const { gateway, key, chain } = setup();
    expect((await current(gateway, key)).state).toBe("on");

    const other = setup();
    other.chain.meter = { device_key: deviceKey, last_seq: 0n, credit: 0n };
    expect((await current(other.gateway, other.key)).state).toBe("off");
    expect(chain.meter?.credit).toBe(10n);
  });

  it("turns off only after the grace period, and a top-up cancels it", async () => {
    const { gateway, key } = setup();
    await gateway.command(meterId);

    gateway.onEvent({ type: "power_off", meterId }, 0);
    gateway.issueDueCommands(GRACE - 1);
    expect((await current(gateway, key)).state).toBe("on");

    gateway.onEvent({ type: "topped_up", meterId, credit: 5n }, 1);
    gateway.issueDueCommands(GRACE);
    expect(await current(gateway, key)).toMatchObject({ state: "on", command_seq: "1" });

    gateway.onEvent({ type: "power_off", meterId }, 2);
    gateway.issueDueCommands(GRACE + 2);
    expect(await current(gateway, key)).toMatchObject({ state: "off", command_seq: "2" });

    gateway.onEvent({ type: "topped_up", meterId, credit: 5n }, 3);
    expect(await current(gateway, key)).toMatchObject({ state: "on", command_seq: "3" });
  });

  it("ignores events for meters it has never served", () => {
    const { gateway, store } = setup();
    gateway.onEvent({ type: "power_off", meterId }, 0);
    expect(store.get(meterId)).toBeUndefined();
  });
});
