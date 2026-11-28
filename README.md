# rea-kit

**Wires REA — the reverse-engineering MCP tool family (upstream npm package `rea-agents`) — into the agent host you actually use, and proves the wiring works.**
Install and verification scripts plus two manuals. It first *discovers* an existing REA hookup (entrypoint and engine variables read from host registrations); only when nothing is found does it fetch the pinned version. **Registrations it did not write are reported, never rewritten.**

**English** · [简体中文](README.zh.md)

> It is not REA itself: no REA binary, no bundled engines (Ghidra / Hopper / JADX / TShark…), no host binary edits, no telemetry.

---

## 0. Naming

| What | Name |
|---|---|
| GitHub repo | **`kit-rea`** |
| npm package | **`@bb406/rea-kit`** — the bare name `rea-kit` was rejected by npm as too similar to the existing package `reakit`; the scoped name is what npm itself suggested |
| CLI binary / directory | `rea-kit` (`npx @bb406/rea-kit`, or install globally and run `rea-kit`) |
| Upstream (not in this package) | `rea-agents`, pinned in `package.json → _upstream.pinnedVersion` (upstream: <https://github.com/morluto/rea>) |

## 1. Why it exists

One REA registration serves exactly one host, and capability has three independent tiers: the MCP channel, the analysis engines, and tool visibility inside the host. Any missing tier looks identical from the agent's side ("no such tool"), which makes guessing the culprit impossible. This kit tests each tier separately.

## 2. Supported hosts

| Host | How | Who writes it |
|---|---|---|
| Claude Code / Claude Desktop / Codex / Cursor / Windsurf / Gemini CLI / opencode / Antigravity / Copilot CLI / VS Code / Devin / Command Code / Grok family | upstream `setup --client <id>`, with this kit organizing, previewing (`--dry-run`) and backing up | upstream |
| **DeepSeek Harness (DSH / Cordis)** | appends a block carrying a `# rea-kit:<fp>` fingerprint | this kit |
| **TRAE** | writes the user-level `<userData>/User/mcp.json` (measured: the MCP list went 4→5 and the agent could call REA tools directly; hot-reloads, no process kill needed) | this kit |
| Any other stdio MCP client | `node scripts/snippet.mjs` prints a paste-ready JSON block | you |

## 3. Quick start

```bash
node scripts/preflight.mjs                      # what's missing on this machine (read-only, also discovers existing hookups)
node scripts/install.mjs --host dsh --dry-run   # rehearse: read-only, writes nothing
node scripts/install.mjs --host dsh             # install (asks once for confirmation)
node scripts/install.mjs --host trae            # for TRAE
node scripts/verify.mjs --host dsh              # six assertions V1–V6 (TRAE: T1–T3 as well)
node scripts/status.mjs                         # the whole picture: hosts, versions, engines, runnable task families
node scripts/probe-config.mjs                   # actually start a server from the config and let it report its tools
node scripts/uninstall.mjs                      # roll back (restores the backup first)
node scripts/doctor.mjs                         # pull upstream's own health check (fetches the pinned version)
node scripts/snippet.mjs                        # paste-ready JSON for any stdio MCP client
```

Manuals: **for humans** [`docs/INSTALL.md`](docs/INSTALL.md); **for the agent installing it for you** [`docs/INSTALL.agent.md`](docs/INSTALL.agent.md) (criteria and rollback per step, plus hard constraints). Working method you can drop into any host as a skill: [`skill/SKILL.md`](skill/SKILL.md). Route selection (which tool first, given a target): [`docs/ROUTING.md`](docs/ROUTING.md). Engines and env: [`docs/ENGINES.md`](docs/ENGINES.md). Bounds and known limits: [`docs/CAPABILITY.md`](docs/CAPABILITY.md).

## 4. What it does

Evidence grades: `observed` measured here · `documented` declared by upstream docs · `unverified` not verified.

| Capability | Notes | Grade |
|---|---|---|
| Version-pinned registration | every fetch of upstream code is `rea-agents@<pin>`, never `@latest` | observed |
| Writes the DSH/Cordis MCP registration | adds only the fingerprint-carrying block; appends to an existing `- insert:` list, **never opens a second one** | observed (assertion) |
| Refuses to overwrite someone else's config | same id without our marker ⇒ returns `conflict`, writes not a single byte | observed |
| Refuses to guess structure | no `- insert:` list in the target file ⇒ returns `refused` and asks you to add it by hand | observed |
| Backup and rollback | always backs up first (name collision within the same second handled); records whether the file existed; uninstall prefers a full restore | observed |
| Engine probe and capability matrix | checks the reality of any env path you set; a missing engine only marks the matching task family as limited | observed |
| Assertion-based self-check | V1–V6 + T1–T3: registration / fingerprint / command resolvable / version match / engine real / required-engine coverage | observed |
| End-to-end probe | starts a server from the config, does the MCP handshake, lets it report the tool list and Ghidra availability | observed (229 tools, Ghidra 12.1.4 available, 8 self-checks ok) |
| **Discovers** entrypoint and engines from existing registrations | when the machine is already wired (even by someone else) it stops reporting "entrypoint missing, engines unset" | observed |
| Existing foreign registration ⇒ WARN, not FAIL | recognizes "same id, not written by us" and says you needn't install; the verdict can still PASS | observed |
| Write-scope guard | with `mustBeInside`, any target outside the allowed root is refused | observed |
| Generic stdio snippet | paste into any MCP client | observed |

## 5. What it does NOT do

1. **Contain REA, bundle any engine, or ship upstream skill files.** Licensing and size; `NOTICE` states how to obtain upstream.
2. **Download, install or upgrade** Ghidra, JDK, JADX, Wireshark, WABT, sigrok, Binwalk, Unblob, Hopper, IDA. Your decision, your cost; the kit only probes and reports.
3. **Edit host binaries or unrelated host config.**
4. **Undo a registration written by upstream `setup`.** Not our bytes; it only shows you the path to remove it.
5. **Claim "the tools will show up in your session".** All-green assertions ≠ a usable session: the kit proves the config starts and the tools exist in the service; whether the host session attached them is proven only by the host's own tool list after a restart.
6. **Verify engines are runnable.** Existence only — a wrong Ghidra version still passes V5 and fails at call time.
7. **Phone home.** The only network use is npm fetching the pinned upstream when you run `install`/`doctor`. `npx` mode needs network and npm; offline machines must use `--rea-dir` / `--rea-entry`.
8. **Perform any reverse engineering itself, or supply an attack plan for any specific target.** It wires tools and verifies the channel; what you analyze and whether you may is your call.
9. **Guarantee the upstream client list.** The 15 client ids come from the pinned version; re-check on upgrade (documented).

## 6. Disk footprint

| Path | When | On uninstall |
|---|---|---|
| `<DSH_HOME>/cordis.patch.yml` | install (append/update our block) | full restore when a snapshot exists; otherwise remove only our block |
| `<DSH_HOME>/cordis.patch.yml.bak-rea-kit-<stamp>` | install (existing file) | kept while state is available; cleaned when state is missing |
| `<DSH_HOME>/.rea-kit/state.json` + `original-cordis.patch.yml` | first install | deleted |
| TRAE `<userData>/User/mcp.json` | `--host trae` install (backup first, idempotent short-circuit) | restored |
| Other host config | **never** (except what upstream `setup` writes, with your confirmation) | not undone by this kit |

No daemon, no autostart, no scheduled tasks. Reads: the target host's config file, `package.json`, engine env presence (never engine contents).

## 7. Known limits, including one real incident

- **A real incident, fixed and now asserted**: `dshHome()` used to let the `DSH_HOME` environment variable override an explicitly passed home argument, so a self-check wrote test content into the real config on this machine. It now resolves explicit argument > environment > default, with a `mustBeInside` guard and a `real-config-untouched` assertion (byte-for-byte comparison before and after). The affected file was restored as it was.
- **A wrong conclusion about TRAE, corrected**: it was once judged "UI only, no reliable file form" — that was wrong. The registration point is `<userData>/User/mcp.json` (read from the TRAE 1.107.1 bundle as `joinPath(userSettingsResource, '..', 'mcp.json')`, then verified by installing here). `~/.trae-cn/mcps/` is a per-session runtime artifact, not the registration point.
- Upstream's client list changes between versions (see §5.9).

## 8. Safety and privacy

- **Write scope is explicit**: only the target host's MCP config, always after a backup, restored on uninstall; never the host install directory.
- **No floating versions**: every fetch is pinned. MCP tool lists and input schemas drift between versions; a floating version would desync an agent's call preparation from the docs and make failures irreproducible. To upgrade: change the field, re-run `verify` and `status`.
- **Hard release gate**: `scripts/scrub.mjs` blocks absolute paths, usernames, IPs, token-shaped strings, databases/logs/screenshots/backups — no pass, no artifact. Kits like this read host config by nature, and host config carries real paths, machine names and sometimes tokens.
- **Two things to do after installing**: ① fully restart the host (not a window reload — the MCP child process must restart); ② in a new session confirm the `rea*` tools appear in the tool list. If they don't, read the host's MCP startup errors — **do not reinstall**.

## 9. Disclaimer & license

- **AS-IS, no warranty of any kind.** These are wiring and verification scripts; they do not warrant that any host loads, any engine runs, or any task completes. To the maximum extent permitted by law, the authors are not liable for any loss arising from their use.
- **No authorization is granted here.** The kit does not alter any engine's behaviour, does not download engines on your behalf, and does not authorize reverse engineering of any commercial software or third-party system. You are responsible for confirming applicable law, your ownership of or authorization for the target, and the license terms of whichever engines you install.
- **Use it only on samples you are entitled to analyze.** Wiring REA against someone else's machine, account or service is out of bounds; this package provides no capability for evading others' protections, obtaining credentials, or covert access.
- **Upstream is separate.** `rea-agents` (upstream: <https://github.com/morluto/rea>) is distributed under its own license; this kit ships none of its source and does not warrant upstream behaviour. Ghidra, Hopper, IDA, JADX, Wireshark and other names belong to their owners.
- **Terms of service of your host and model provider remain your responsibility.** Code and docs: MIT.
