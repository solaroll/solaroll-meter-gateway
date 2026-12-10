import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { RejectedError, asRejected, parseEvent } from "../src/chain.js";

const id = Buffer.alloc(32, 9);
const topic = (name: string): unknown[] =>
  [xdr.ScVal.scvSymbol(name), nativeToScVal(id)].map((value): unknown => scValToNative(value));

describe("parseEvent", () => {
  it("reads power_off and topped_up as the contract emits them", () => {
    expect(parseEvent(topic("power_off"), null)).toEqual({
      type: "power_off",
      meterId: id.toString("hex"),
    });
    const value: unknown = scValToNative(
      nativeToScVal(
        { amount: 5n, credit: 7n },
        { type: { amount: ["symbol", "i128"], credit: ["symbol", "i128"] } },
      ),
    );
    expect(parseEvent(topic("topped_up"), value)).toEqual({
      type: "topped_up",
      meterId: id.toString("hex"),
      credit: 7n,
    });
  });

  it("ignores events the gateway does not act on", () => {
    expect(parseEvent(topic("usage"), null)).toBeNull();
    expect(parseEvent(["gateway_changed"], null)).toBeNull();
  });
});

describe("asRejected", () => {
  it("keeps the contract error code", () => {
    const error = asRejected(new Error("HostError: Error(Contract, #7)"));
    expect(error).toBeInstanceOf(RejectedError);
    expect((error as RejectedError).code).toBe(7);
  });

  it("treats a failed signature check as a rejection without a code", () => {
    const error = asRejected(new Error("HostError: Error(Crypto, InvalidInput)"));
    expect((error as RejectedError).code).toBeNull();
  });

  it("leaves network errors alone so they are retried", () => {
    const network = new Error("connect ECONNREFUSED");
    expect(asRejected(network)).toBe(network);
  });
});
