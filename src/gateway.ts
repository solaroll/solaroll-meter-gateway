import type { Keypair } from "@stellar/stellar-sdk";
import { type Chain, MeterErrorCode, RejectedError, type MeterEvent } from "./chain.js";
import {
  commandMessage,
  ed25519PublicKey,
  fromHex,
  parseU64,
  usageMessage,
  verifySignature,
  type PowerState,
} from "./protocol.js";
import type { MeterState, Store } from "./store.js";

/** A request the gateway refuses; the server maps it to docs/API.md errors. */
export class GatewayError extends Error {
  readonly code: "BAD_SIGNATURE" | "NOT_FOUND" | "REPLAYED_REPORT" | "UPSTREAM_UNAVAILABLE";
  readonly lastSeq?: string;

  constructor(code: GatewayError["code"], message: string, lastSeq?: string) {
    super(message);
    this.name = "GatewayError";
    this.code = code;
    if (lastSeq !== undefined) this.lastSeq = lastSeq;
  }
}

export interface UsageReport {
  wh: string;
  report_seq: string;
  signature: string;
}

export interface Command {
  state: PowerState;
  command_seq: string;
  signature: string;
}

interface Log {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
}

/**
 * The gateway's behaviour, independent of HTTP and timers: accept signed
 * reports, submit them in order, and turn contract events into signed
 * on/off commands (docs/METER_PROTOCOL.md).
 */
export class Gateway {
  constructor(
    private readonly chain: Chain,
    private readonly store: Store,
    private readonly key: Keypair,
    private readonly graceMs: number,
    private readonly log: Log,
  ) {}

  /** The raw ed25519 key meters check commands with, as hex. */
  publicKey(): string {
    return Buffer.from(this.key.rawPublicKey()).toString("hex");
  }

  /** The stored state, fetched from the chain the first time a meter is seen. */
  private async meter(meterId: string): Promise<MeterState> {
    const known = this.store.get(meterId);
    if (known) return known;
    let found;
    try {
      found = await this.chain.getMeter(fromHex(meterId, 32, "meter_id"));
    } catch {
      throw new GatewayError("UPSTREAM_UNAVAILABLE", "Stellar RPC did not answer; retry later");
    }
    if (!found) throw new GatewayError("NOT_FOUND", "This meter is not registered");
    const state: MeterState = {
      device_key: Buffer.from(found.device_key).toString("hex"),
      last_seq: found.last_seq.toString(),
      queue: [],
      command: { state: found.credit > 0n ? "on" : "off", seq: "1", off_at: null },
    };
    this.store.save(meterId, state);
    return state;
  }

  /** Checks a report like the contract will, then queues it. */
  async acceptUsage(meterId: string, report: UsageReport): Promise<void> {
    const state = await this.meter(meterId);
    const wh = parseU64(report.wh, "wh");
    const seq = parseU64(report.report_seq, "report_seq");
    const message = usageMessage(fromHex(meterId, 32, "meter_id"), wh, seq);
    const key = ed25519PublicKey(fromHex(state.device_key, 32, "device_key"));
    if (!verifySignature(key, message, fromHex(report.signature, 64, "signature"))) {
      throw new GatewayError("BAD_SIGNATURE", "The signature does not match the device key");
    }
    if (seq <= BigInt(state.last_seq)) {
      throw new GatewayError(
        "REPLAYED_REPORT",
        `report_seq must be above ${state.last_seq}`,
        state.last_seq,
      );
    }
    this.store.save(meterId, {
      ...state,
      last_seq: seq.toString(),
      queue: [...state.queue, { wh: report.wh, report_seq: report.report_seq, signature: report.signature }],
    });
  }

  /**
   * Submits every queued report, oldest first per meter. A network failure
   * leaves the report queued for the next round; a rejection drops it.
   * The meter's state is read again after every chain call, because reports
   * and events are handled while the call waits.
   */
  async submitQueued(): Promise<void> {
    for (const [meterId] of this.store.all()) {
      for (;;) {
        const next = this.store.get(meterId)?.queue[0];
        if (!next) break;
        try {
          await this.chain.reportUsage({
            meterId: fromHex(meterId, 32, "meter_id"),
            wh: BigInt(next.wh),
            reportSeq: BigInt(next.report_seq),
            signature: fromHex(next.signature, 64, "signature"),
          });
          this.log.info({ meterId, report_seq: next.report_seq }, "report confirmed");
        } catch (error) {
          if (!(error instanceof RejectedError)) {
            this.log.warn({ meterId, err: error }, "report not submitted; will retry");
            break;
          }
          const level = error.code === MeterErrorCode.ReplayedReport ? "info" : "warn";
          this.log[level]({ meterId, report_seq: next.report_seq, code: error.code }, "report rejected by the chain; dropped");
        }
        const current = this.store.get(meterId);
        if (current) {
          this.store.save(meterId, {
            ...current,
            queue: current.queue.filter((report) => report.report_seq !== next.report_seq),
          });
        }
      }
    }
  }

  /** Applies a contract event to the meter's command state. */
  onEvent(event: MeterEvent, now: number): void {
    const state = this.store.get(event.meterId);
    if (!state) return; // A meter the gateway has never served; its first poll reads the chain.
    const command = state.command;
    if (event.type === "power_off") {
      if (command.state === "on" && command.off_at === null) {
        this.store.save(event.meterId, { ...state, command: { ...command, off_at: now + this.graceMs } });
      }
      return;
    }
    if (event.credit <= 0n) return;
    const on = { off_at: null };
    this.store.save(event.meterId, {
      ...state,
      command:
        command.state === "off"
          ? { ...on, state: "on", seq: (BigInt(command.seq) + 1n).toString() }
          : { ...command, ...on },
    });
  }

  /** Issues every off command whose grace period has passed. */
  issueDueCommands(now: number): void {
    for (const [meterId, state] of this.store.all()) {
      const { off_at, seq } = state.command;
      if (off_at !== null && off_at <= now) {
        this.store.save(meterId, {
          ...state,
          command: { state: "off", seq: (BigInt(seq) + 1n).toString(), off_at: null },
        });
        this.log.info({ meterId }, "off command issued");
      }
    }
  }

  /** The meter's current command, signed with the gateway key. */
  async command(meterId: string): Promise<Command> {
    const { state, seq } = (await this.meter(meterId)).command;
    const message = commandMessage(fromHex(meterId, 32, "meter_id"), state, BigInt(seq));
    return {
      state,
      command_seq: seq,
      signature: Buffer.from(this.key.sign(Buffer.from(message))).toString("hex"),
    };
  }
}
