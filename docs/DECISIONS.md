# Decisions

Architecture and product decisions for this repo, newest first. Add an entry whenever a choice is made that the PRD, SPEC or standards do not already settle. Never edit an old entry; if a decision changes, add a new entry that supersedes it.

## 2026-12-11: The gateway keeps state in JSON files, one per meter

- Status: accepted
- Context: accepted reports must survive a restart until the chain confirms them, and command state must too.
- Decision: one JSON file per meter plus an event cursor under `DATA_DIR`, written to a temporary file and renamed into place. One gateway process per data directory.
- Reason: a few small files per meter need no database server; the rename keeps every file whole after a crash.
- Consequences: running two gateway processes on one directory is not supported. Moving to SQLite or Postgres is a candidate when one gateway serves thousands of meters.

## 2026-12-11: The contract client loads on first use

- Status: accepted
- Context: the first testnet run crashed at start-up because one RPC call failed.
- Decision: the meter contract client is loaded on first use and loaded again after a failure; event reads and submissions retry on the next round.
- Reason: a gateway must keep accepting reports while Stellar RPC is briefly unreachable.
- Consequences: a wrong `METER_CONTRACT_ID` shows up in the log on the first chain call, not at start-up.

## 2026-12-11: Integers sent as JSON numbers are refused

- Status: accepted
- Context: Fastify converts types by default, so `"wh": 1500` would be accepted as `"1500"`.
- Decision: type coercion is off; integers must be decimal strings, as the protocol says.
- Reason: a JSON number above 2^53 has already lost precision before the gateway sees it.
- Consequences: a meter that sends numbers gets `400 INVALID_PARAMS`.

## 2026-12-10: HTTPS with meter polling in protocol v1, not MQTT

- Status: accepted
- Context: the project plan allows MQTT or HTTPS between meters and the gateway.
- Decision: v1 is HTTPS with JSON only. Meters post usage reports and poll for their on/off command.
- Reason: polling works behind any home router, needs no broker to run or secure, and is easy for hardware makers to test with curl. Signed commands make polling safe: a meter obeys only the gateway's key.
- Consequences: commands reach a meter within one poll interval (60 s, 10 s just after a top-up). MQTT can be added later as protocol v2 without changing the signed messages.

## 2026-12-10: One key for the gateway's transactions and commands

- Status: accepted
- Context: the gateway signs `report_usage` transactions with a Stellar account and signs on/off commands for meters.
- Decision: both use `GATEWAY_SECRET` (a Stellar ed25519 seed). Meters are provisioned with its public key.
- Reason: one secret to protect and rotate; the contract's `set_gateway` and a meter re-provisioning happen together anyway.
- Consequences: rotating the key means updating the contract's gateway and every meter; the threat model (M4) covers key theft.

## 2026-12-10: Off command waits a grace period

- Status: accepted
- Context: the PRD says turning power off is serious and needs a grace period.
- Decision: the off command is issued `OFF_GRACE_SECS` (default 900) after `power_off`, and cancelled by a top-up in that window. A meter that cannot reach the gateway keeps its last state.
- Reason: households get warning time, and a gateway outage never cuts power.
- Consequences: a household can use up to the grace period's energy unpaid; operators choose the value.

## 2026-12-10: Integers as decimal strings in JSON

- Status: accepted
- Decision: `wh`, `report_seq` and `command_seq` travel as decimal strings and are parsed into `bigint`.
- Reason: JSON numbers lose precision above 2^53; the contract uses `u64`.

## 2026-12-10: Organization, owners and repo split

- Status: accepted
- Context: Solaroll is built by two people. The name was checked on 2026-12-10: no GitHub account or repo used it.
- Decision: GitHub organization `solaroll`, owned by OTimileyin and akinyemi07 (both owners). OTimileyin builds `solaroll-contracts` and `solaroll-meter-gateway`; akinyemi07 builds `solaroll-operator-web`. Each commits under their own account and noreply email.
- Reason: two people never change the same files at once, and each repo's history shows who built it.
- Consequences: pull requests from the other owner are reviewed and merged locally with `git merge --no-ff`.
