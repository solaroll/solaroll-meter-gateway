# Decisions

Architecture and product decisions for this repo, newest first. Add an entry whenever a choice is made that the PRD, SPEC or standards do not already settle. Never edit an old entry; if a decision changes, add a new entry that supersedes it.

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
