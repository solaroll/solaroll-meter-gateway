import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";
import { validEnv as valid } from "./support/env.js";

describe("loadConfig", () => {
  it("reads a valid environment and fills the defaults", () => {
    expect(loadConfig(valid)).toEqual({
      ...valid,
      PORT: 8080,
      LOG_LEVEL: "info",
      DATA_DIR: "./data",
      OFF_GRACE_SECS: 900,
      EVENT_POLL_SECS: 5,
    });
  });

  it("coerces PORT from a string", () => {
    expect(loadConfig({ ...valid, PORT: "9000" }).PORT).toBe(9000);
  });

  it("refuses mainnet until the mainnet milestone", () => {
    expect(() => loadConfig({ ...valid, STELLAR_NETWORK: "mainnet" })).toThrow(/testnet/);
  });

  it("refuses a plain-http RPC URL", () => {
    expect(() => loadConfig({ ...valid, STELLAR_RPC_URL: "http://localhost:8000" })).toThrow(
      /https/,
    );
  });

  it("refuses a malformed gateway secret without echoing it", () => {
    try {
      loadConfig({ ...valid, GATEWAY_SECRET: "SNOTASECRETATALL" });
      expect.unreachable();
    } catch (error) {
      const issues = (error as ConfigError).issues.join("\n");
      expect(issues).toContain("GATEWAY_SECRET");
      expect(issues).not.toContain("SNOTASECRETATALL");
    }
  });

  it("lists every problem at once", () => {
    try {
      loadConfig({ PORT: "0" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const issues = (error as ConfigError).issues.join("\n");
      expect(issues).toContain("STELLAR_NETWORK");
      expect(issues).toContain("STELLAR_RPC_URL");
      expect(issues).toContain("STELLAR_NETWORK_PASSPHRASE");
      expect(issues).toContain("PORT");
    }
  });
});
