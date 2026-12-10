import { Keypair, StrKey } from "@stellar/stellar-sdk";

/** A valid test environment. The keys are random per run and never used on chain. */
export const validEnv = {
  STELLAR_NETWORK: "testnet",
  STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
  STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  METER_CONTRACT_ID: StrKey.encodeContract(Buffer.alloc(32, 1)),
  GATEWAY_SECRET: Keypair.random().secret(),
};
