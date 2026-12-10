/**
 * A simulated household meter for demos and testnet checks. It does exactly
 * what docs/METER_PROTOCOL.md asks of a real meter, and nothing more.
 *
 *   npm run simulate -- init          new meter id and device key; prints both
 *   npm run simulate -- report <wh>   signs and sends one usage report
 *   npm run simulate -- poll          fetches, checks and obeys the current command
 *
 * Environment: GATEWAY_URL (default http://localhost:8080), SIM_FILE
 * (default ./data/simulator.json). The file holds a test device key: never
 * use it for a real meter.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  commandMessage,
  ed25519PublicKey,
  fromHex,
  usageMessage,
  verifySignature,
  type PowerState,
} from "./protocol.js";

interface SimulatedMeter {
  meter_id: string;
  /** PKCS#8 DER of the device's ed25519 private key, hex. */
  private_key: string;
  report_seq: string;
  command_seq: string;
  state: PowerState;
}

const gatewayUrl = process.env.GATEWAY_URL ?? "http://localhost:8080";
const file = process.env.SIM_FILE ?? "./data/simulator.json";

function load(): SimulatedMeter {
  return JSON.parse(readFileSync(file, "utf8")) as SimulatedMeter;
}

function save(meter: SimulatedMeter): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(meter, null, 2));
}

function deviceKey(meter: SimulatedMeter): string {
  const der = createPublicKey(createPrivateKey({ key: Buffer.from(meter.private_key, "hex"), format: "der", type: "pkcs8" }))
    .export({ format: "der", type: "spki" });
  return der.subarray(-32).toString("hex");
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

async function report(meter: SimulatedMeter, wh: bigint): Promise<void> {
  const seq = BigInt(meter.report_seq) + 1n;
  const key = createPrivateKey({ key: Buffer.from(meter.private_key, "hex"), format: "der", type: "pkcs8" });
  const signature = sign(null, usageMessage(fromHex(meter.meter_id, 32, "meter_id"), wh, seq), key);
  const response = await fetch(`${gatewayUrl}/v1/meters/${meter.meter_id}/usage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wh: wh.toString(), report_seq: seq.toString(), signature: signature.toString("hex") }),
  });
  const body = await json(response);
  console.log(response.status, JSON.stringify(body));
  if (response.status === 202) {
    save({ ...meter, report_seq: seq.toString() });
  } else if (response.status === 409) {
    // The protocol's recovery: move the counter past last_seq and sign again.
    const lastSeq = (body.error as { last_seq?: string } | undefined)?.last_seq;
    if (lastSeq) await report({ ...meter, report_seq: lastSeq }, wh);
  }
}

async function poll(meter: SimulatedMeter): Promise<void> {
  const info = await json(await fetch(`${gatewayUrl}/v1/gateway`));
  const command = await json(await fetch(`${gatewayUrl}/v1/meters/${meter.meter_id}/command`));
  const state = command.state as PowerState;
  const seq = BigInt(command.command_seq as string);
  const valid = verifySignature(
    ed25519PublicKey(fromHex(info.public_key as string, 32, "public_key")),
    commandMessage(fromHex(meter.meter_id, 32, "meter_id"), state, seq),
    fromHex(command.signature as string, 64, "signature"),
  );
  if (!valid) {
    console.log("command signature does not verify; relay unchanged:", meter.state);
    return;
  }
  if (seq > BigInt(meter.command_seq)) {
    save({ ...meter, state, command_seq: seq.toString() });
    console.log(`relay ${state} (command ${seq.toString()})`);
  } else {
    console.log(`relay stays ${meter.state} (command ${seq.toString()} already obeyed)`);
  }
}

async function main(): Promise<void> {
  const [command, argument] = process.argv.slice(2);
  if (command === "init") {
    const { privateKey } = generateKeyPairSync("ed25519");
    const meter: SimulatedMeter = {
      meter_id: randomBytes(32).toString("hex"),
      private_key: privateKey.export({ format: "der", type: "pkcs8" }).toString("hex"),
      report_seq: "0",
      command_seq: "0",
      state: "off",
    };
    save(meter);
    console.log(JSON.stringify({ meter_id: meter.meter_id, device_key: deviceKey(meter) }, null, 2));
  } else if (command === "report" && argument && /^[0-9]+$/.test(argument)) {
    await report(load(), BigInt(argument));
  } else if (command === "poll") {
    await poll(load());
  } else {
    console.error("usage: simulate init | report <wh> | poll");
    process.exitCode = 2;
  }
}

await main();
