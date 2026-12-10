import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const valid = {
  STELLAR_NETWORK: "testnet",
  STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
  STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
};

describe("loadConfig", () => {
  it("reads a valid environment and fills the defaults", () => {
    expect(loadConfig(valid)).toEqual({ ...valid, PORT: 8080, LOG_LEVEL: "info" });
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
