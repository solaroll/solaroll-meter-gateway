import { Keypair, rpc, scValToNative } from "@stellar/stellar-sdk";
import { basicNodeSigner, Client, type AssembledTransaction } from "@stellar/stellar-sdk/contract";
import type { Config } from "./config.js";

/**
 * The `meter` contract calls and events this service uses (solaroll-contracts
 * SPEC.md), behind an interface so the gateway can be tested without a network.
 */

/** `MeterError` codes the gateway reacts to. */
export const MeterErrorCode = { MeterNotFound: 2, ReplayedReport: 7 } as const;

/** A call the chain refused for good: a contract error or a failed signature check. */
export class RejectedError extends Error {
  /** The contract's error code, or null for a host error such as a bad signature. */
  readonly code: number | null;

  constructor(code: number | null, message: string) {
    super(message);
    this.name = "RejectedError";
    this.code = code;
  }
}

/** Turns an SDK error into a RejectedError when the chain refused the call itself. */
export function asRejected(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  const contract = /Error\(Contract, #(\d+)\)/.exec(message);
  if (contract) return new RejectedError(Number(contract[1]), message);
  if (/Error\(Crypto, /.test(message)) return new RejectedError(null, message);
  return error;
}

export interface ChainMeter {
  device_key: Uint8Array;
  last_seq: bigint;
  credit: bigint;
}

export type MeterEvent =
  | { type: "power_off"; meterId: string }
  | { type: "topped_up"; meterId: string; credit: bigint };

export interface Chain {
  /** The meter, or null when it is not registered. */
  getMeter(meterId: Uint8Array): Promise<ChainMeter | null>;
  /** Submits one signed report and waits for it to be confirmed. */
  reportUsage(report: {
    meterId: Uint8Array;
    wh: bigint;
    reportSeq: bigint;
    signature: Uint8Array;
  }): Promise<void>;
  /** Meter events after `cursor`; with no cursor, from the latest ledger on. */
  events(cursor: string | null): Promise<{ events: MeterEvent[]; cursor: string }>;
}

/** The methods of the `meter` contract this service calls. */
interface MeterMethods {
  get_meter(args: { meter_id: Buffer }): Promise<
    AssembledTransaction<{ device_key: Buffer; last_seq: bigint; credit: bigint }>
  >;
  report_usage(args: {
    gateway: string;
    meter_id: Buffer;
    wh: bigint;
    report_seq: bigint;
    signature: Buffer;
  }): Promise<AssembledTransaction<null>>;
}

async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw asRejected(error);
  }
}

/** Reads one contract event; null for events the gateway does not act on. */
export function parseEvent(topic: unknown[], value: unknown): MeterEvent | null {
  const [name, meterId] = topic;
  if (!(meterId instanceof Uint8Array)) return null;
  const id = Buffer.from(meterId).toString("hex");
  if (name === "power_off") return { type: "power_off", meterId: id };
  if (name === "topped_up") {
    const credit = (value as { credit?: unknown } | null)?.credit;
    if (typeof credit === "bigint") return { type: "topped_up", meterId: id, credit };
  }
  return null;
}

/** The real chain: the meter contract's spec fetched from the network, signed with the gateway key. */
export function stellarChain(config: Config): Chain {
  const keypair = Keypair.fromSecret(config.GATEWAY_SECRET);
  const { signTransaction } = basicNodeSigner(keypair, config.STELLAR_NETWORK_PASSPHRASE);
  // Loaded on first use and again after a failure, so an RPC outage at start-up is not fatal.
  let loaded: Promise<MeterMethods> | null = null;
  const meterClient = (): Promise<MeterMethods> => {
    loaded ??= Client.from({
      contractId: config.METER_CONTRACT_ID,
      networkPassphrase: config.STELLAR_NETWORK_PASSPHRASE,
      rpcUrl: config.STELLAR_RPC_URL,
      publicKey: keypair.publicKey(),
      signTransaction,
    }).then(
      (client) => client as unknown as MeterMethods,
      (error: unknown) => {
        loaded = null;
        throw error;
      },
    );
    return loaded;
  };
  const server = new rpc.Server(config.STELLAR_RPC_URL);
  const filters: rpc.Api.EventFilter[] = [
    { type: "contract", contractIds: [config.METER_CONTRACT_ID] },
  ];

  return {
    getMeter: (meterId) =>
      call(async () => {
        try {
          const { result } = await (await meterClient()).get_meter({ meter_id: Buffer.from(meterId) });
          return {
            device_key: Uint8Array.from(result.device_key),
            last_seq: result.last_seq,
            credit: result.credit,
          };
        } catch (error) {
          const rejected = asRejected(error);
          if (rejected instanceof RejectedError && rejected.code === MeterErrorCode.MeterNotFound) {
            return null;
          }
          throw rejected;
        }
      }),

    reportUsage: ({ meterId, wh, reportSeq, signature }) =>
      call(async () => {
        const tx = await (await meterClient()).report_usage({
          gateway: keypair.publicKey(),
          meter_id: Buffer.from(meterId),
          wh,
          report_seq: reportSeq,
          signature: Buffer.from(signature),
        });
        await tx.signAndSend();
      }),

    events: async (cursor) => {
      const request: rpc.Api.GetEventsRequest = cursor
        ? { filters, cursor, limit: 100 }
        : { filters, startLedger: (await server.getLatestLedger()).sequence, limit: 100 };
      const response = await server.getEvents(request);
      const events = response.events
        .map((event) =>
          parseEvent(
            event.topic.map((t): unknown => scValToNative(t)),
            scValToNative(event.value) as unknown,
          ),
        )
        .filter((event): event is MeterEvent => event !== null);
      return { events, cursor: response.cursor };
    },
  };
}
