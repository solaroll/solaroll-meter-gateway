import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { RejectedError } from "../src/chain.js";
import { Gateway, GatewayError } from "../src/gateway.js";
import { commandMessage, ed25519PublicKey, verifySignature } from "../src/protocol.js";
import { GRACE, deviceKey, idBytes, meterId, setup, signed } from "./support/fake-chain.js";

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

describe("submitQueued while the chain call is in flight", () => {
  /** A chain whose reportUsage waits until the test releases it. */
  function slowSetup() {
    const base = setup();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = base.chain.reportUsage.bind(base.chain);
    base.chain.reportUsage = async (args) => {
      await gate;
      return original(args);
    };
    return { ...base, release };
  }

  it("keeps a report accepted while the chain call was waiting", async () => {
    const { gateway, store, chain, release } = slowSetup();
    await gateway.acceptUsage(meterId, signed(10n, 1n));

    const submitting = gateway.submitQueued();
    await gateway.acceptUsage(meterId, signed(10n, 2n)); // arrives during the await
    release();
    await submitting;

    // Report 2 was not lost: it is submitted in the same round and last_seq stays 2.
    expect(chain.submitted).toEqual([1n, 2n]);
    expect(store.get(meterId)?.last_seq).toBe("2");
    expect(store.get(meterId)?.queue).toEqual([]);
  });

  it("keeps a power_off handled while the chain call was waiting", async () => {
    const { gateway, store, release } = slowSetup();
    await gateway.acceptUsage(meterId, signed(10n, 1n));

    const submitting = gateway.submitQueued();
    gateway.onEvent({ type: "power_off", meterId }, 100); // arrives during the await
    release();
    await submitting;

    expect(store.get(meterId)?.command.off_at).toBe(100 + GRACE);
    gateway.issueDueCommands(100 + GRACE);
    expect(store.get(meterId)?.command.state).toBe("off");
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
