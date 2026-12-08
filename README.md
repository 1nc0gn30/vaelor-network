<div align="center">

# Vaelor Network (VLR)

Feeless account-lattice DAG ledger with native escrow, `@handles`, passkey wallets, and Proof-of-Useful-Work minting.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE) [![Version](https://img.shields.io/badge/version-1.1.0-informational?style=flat-square)](package.json) [![Node](https://img.shields.io/badge/node-%3E%3D18-green?style=flat-square)](package.json) [![Tests](https://img.shields.io/badge/tests-http__guards_%2B_verify__lattice-lightgrey?style=flat-square)](test/)

</div>

## Metrics

| Finality | Fee | Consensus | Unit |
| --- | --- | --- | --- |
| `<20ms` lattice settlement | `$0.00` gas | 4-of-5 validator BFT quorum | `1 VLR = 1,000,000 vael` |

Sources: `bin/vaelor-cli` (`status` output), `src/core/lattice.js` (`VAEL_PER_VLR`), `server.js` (quorum routes).

## 30-Second Quickstart

```bash
npm start                                             # node server.js -> http://127.0.0.1:8140
node bin/vaelor-cli status --rpc http://127.0.0.1:8140
node bin/vaelor-cli balance @1nc0gn30
node bin/vaelor-cli send @1nc0gn30 @sprig 25.5 "lunch"
node bin/vaelor-cli mine @1nc0gn30 SECURITY_ENTROPY_SCAN
node bin/vaelor-cli check @sprig
npm test                                              # test/http_guards.js && test/verify_lattice.js
```

Defaults: `PORT=8140`, `HOST=127.0.0.1` (`server.js`); state at `data/vaelor_lattice_state.json` (`VAELOR_STATE_FILE` overrides it). Static site publishes from `public/` (`netlify.toml`).

## Architecture

```mermaid
flowchart LR
    A["@sender chain: SEND"] --> Q["BFT quorum (4 of 5)"]
    Q --> B["@receiver chain: RECEIVE"]
    B --> C["GET /api/snapshot, /api/explorer/blocks"]
    A --> E["POST /api/escrows/create"]
    E --> R["POST /api/escrows/resolve"]
```

Each account holds its own chain (`OPEN`, `SEND`, `RECEIVE`, `ESCROW_LOCK`, `ESCROW_RELEASE`, `POUW_MINT`); settlement is a paired `SEND`/`RECEIVE` across two chains, attested by the quorum in `src/core/consensus.js`.

## CLI / API

| Type | Command / Route | Purpose |
| --- | --- | --- |
| CLI | `vaelor-cli status` | Supply, block count, quorum state (`GET /api/snapshot`) |
| CLI | `vaelor-cli balance [@handle]` | Liquid, staked, and credit balances |
| CLI | `vaelor-cli send <from> <to> <amt> [memo]` | Transfer (`POST /api/tx/send`, alias `/api/transfer`) |
| CLI | `vaelor-cli mine [@handle] [type]` | Mint PoUW block (`POST /api/pouw/submit`) |
| CLI | `vaelor-cli check <@handle>` | Lookalike/phishing risk report |
| CLI | `vaelor-cli escrow <create\|release\|refund\|split\|list>` | Escrow lifecycle (`/api/escrows/*`, `/api/escrow/release`, `/api/escrow/refund`) |
| CLI | `vaelor-cli --rpc <url> --offline --json` | Select endpoint (`http://127.0.0.1:8140`), local mode, JSON output |
| API | `GET /api/health`, `/api/status`, `/api/snapshot` | Liveness and network snapshot |
| API | `POST /api/accounts/register` | Open `@handle` account |
| API | `GET /api/explorer/blocks`, `POST /api/explorer/verify-block` | Read and verify blocks |
| API | `GET /api/consensus/validators` | Quorum membership and threshold |
| API | `GET/POST /api/staking/*`, `/api/receipts`, `/api/vouchers` | Vault, receipts, offline vouchers |

Full command list: `node bin/vaelor-cli help`. Python TUI: `python3 bin/vaelor-network-tui --benchmark`. Agent tools: `src/mcp/vaelor_mcp.js`. Browser checkout: `public/vaelor-pay.js`.

<details>
<summary>Repository tree</summary>

```text
server.js                  # node entry (PORT 8140, HOST 127.0.0.1)
package.json               # @nullaitech/vaelor-network 1.1.0, bin/vaelor-cli, npm scripts
netlify.toml               # publish = public
bin/vaelor-cli             # node CLI (status/balance/send/mine/check/escrow/...)
bin/vaelor-network-tui     # python3 TUI and benchmark (--json/--benchmark/--frames)
src/core/lattice.js        # lattice engine, VAEL_PER_VLR, escrow, PoUW
src/core/consensus.js      # 5-validator BFT quorum
src/lattice.js             # re-export of core lattice
src/mcp/vaelor_mcp.js      # MCP server (agent tools)
test/http_guards.js        # HTTP guard suite (ephemeral port, isolated state)
test/verify_lattice.js     # lattice conservation and signature suite
test/test_view_links.js    # public/index.html view-link assertions
public/index.html          # web client
public/vaelor-pay.js       # merchant checkout embed
data/                      # lattice state (VAELOR_STATE_FILE) + WAL
```

</details>

## License

MIT. Built by Neal Frazier Tech ([@1nc0gn30](https://github.com/1nc0gn30)) / NullAI Platform.
