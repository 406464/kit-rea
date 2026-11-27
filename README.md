# rea-kit

**把 REA（逆向工程 MCP 工具族，上游 npm 包 `rea-agents`）接进你正在用的 agent 宿主，并证明它真接上了。**
一套「接线 + 体检」的脚本与两份手册：它会先**发现**本机已有的 REA 接法（入口与引擎变量从宿主注册里读），发现不了才按锁定版本去取；**对不是它写的注册只报告、不改写**。

**Wire REA (the reverse-engineering MCP tool family, upstream npm package `rea-agents`) into the agent host you actually use — and prove the wiring works.** A set of install/verify scripts plus two manuals. It first *discovers* an existing REA hookup (entrypoint and engine vars read from host registrations); only when nothing is found does it fetch the version-pinned package. **Registrations it didn't write are reported, never rewritten.**

> **它不是什么 / What it is not**：不含 REA 本体，不捆绑任何引擎（Ghidra / Hopper / JADX / TShark…），不改任何宿主的二进制，不联网上报任何东西。
> It contains no REA binary, bundles no engines, patches no host binaries, and phones home about nothing.

---

## 0. 名字 / Naming

| 用途 | 名字 |
|---|---|
| GitHub 仓库 | **`kit-rea`** |
| npm 包名 | **`@bb406/rea-kit`**（`rea-kit` 这个名字被 npm 以「与既有包 `reakit` 过于近似」拒了，403；按 npm 自己的建议改用作用域名） |
| CLI / 目录名 / bin | `rea-kit`（`npx @bb406/rea-kit`、`npm i -g @bb406/rea-kit` 之后命令仍是 `rea-kit`） |
| 上游本体（不在本包内） | `rea-agents`，版本锁定见 `package.json` 的 `_upstream.pinnedVersion`（上游：<https://github.com/morluto/rea>） |

The repo is `kit-rea`; on npm the package is `@bb406/rea-kit` — the bare name `rea-kit` was rejected by npm as too similar to the existing package `reakit`. The CLI binary stays `rea-kit`. Neither ships the REA code itself; upstream stays a version-pinned dependency you fetch.

## 1. 为什么需要它 / Why

REA 一次注册只对**一个宿主**有效，而它的能力分三档：MCP 通道、分析引擎（Ghidra / Hopper / JADX / TShark…）、宿主端的工具可见性。任何一环缺了，agent 看到的都是「工具不存在」或「这个我做不到」——很难判断缺的是哪一环。本套件把这三环拆开各自验证。

One registration is per host, and capability has three independent tiers: the MCP channel, the analysis engines, and tool visibility inside the host. Any missing tier looks identical from the agent's side ("no such tool"), which makes guessing the culprit impossible. This kit tests each tier separately.

## 2. 支持的宿主 / Supported hosts

| 宿主 Host | 注册方式 / How | 谁写 / Written by |
|---|---|---|
| Claude Code / Claude Desktop / Codex / Cursor / Windsurf / Gemini CLI / opencode / Antigravity / Copilot CLI / VS Code / Devin / Command Code / Grok 系 | 上游自带的 `setup --client <id>`，本包只做组织、预览（`--dry-run`）与备份 | 上游 Upstream |
| **DeepSeek Harness（DSH / Cordis）** | 写 `cordis.patch.yml` 里带 `# rea-kit:<fp>` 指纹的一段 | 本包 this kit |
| **TRAE** | 写用户级 `<userData>/User/mcp.json`（实测：写入后 MCP 列表 4→5，agent 可直接调用 REA 工具；**热加载**，不必杀进程） | 本包 this kit |
| 其它任何支持 stdio MCP 的客户端 | `node scripts/snippet.mjs` 吐一份可粘贴 JSON | 你 You |

## 3. 快速上手 / Quick start

```bash
node scripts/preflight.mjs                      # 本机缺哪一环（只读体检，含发现现成接法）
node scripts/install.mjs --host dsh --dry-run    # 演练：只读，不落盘
node scripts/install.mjs --host dsh              # 实际安装（会问一次确认）
node scripts/install.mjs --host trae             # 给 TRAE 装
node scripts/verify.mjs --host dsh               # 六道断言 V1–V6（TRAE 另有 T1–T3）
node scripts/status.mjs                          # 全貌：宿主、版本、引擎、可跑的任务族
node scripts/probe-config.mjs                    # 按配置真起一个服务，让它自报工具与引擎
node scripts/uninstall.mjs                       # 退回（优先整份还原备份）
node scripts/doctor.mjs                          # 拉上游自己的体检（联网时按锁定版本取包）
node scripts/snippet.mjs                         # 给任意 stdio MCP 客户端的可粘贴 JSON
```

手册两份：**给人** [`docs/INSTALL.md`](docs/INSTALL.md)；**给代你安装的 agent** [`docs/INSTALL.agent.md`](docs/INSTALL.agent.md)（每步带判据与回滚，含「什么不许做」的硬约束）。作业法可拷进任何宿主当技能：[`skill/SKILL.md`](skill/SKILL.md)。路线选择（拿到目标后第一个工具该调哪个）：[`docs/ROUTING.md`](docs/ROUTING.md)。引擎与 env 对照：[`docs/ENGINES.md`](docs/ENGINES.md)。边界与已知限制：[`docs/CAPABILITY.md`](docs/CAPABILITY.md)。

## 4. 能做到什么（带证据等级）/ What it does

证据等级 / evidence: `observed` 本机实测 · `documented` 上游文档声明 · `unverified` 未验证。

| 能力 | 说明 | 证据 |
|---|---|---|
| 版本锁定注册 | 所有获取上游代码的动作都带 `rea-agents@<pin>`，不浮动 `@latest` | observed |
| 写 DSH/Cordis 的 MCP 注册 | 只加带指纹的一段；已有 `- insert:` 列表上追加，**不开第二个** | observed（自检断言） |
| 拒绝覆盖别人的配置 | 同 id 但没有我们的标记 → 返回 `conflict`，一个字节都不写 | observed |
| 拒绝猜结构 | 目标文件里没有 `- insert:` 列表 → 返回 `refused`，让使用者手工加 | observed |
| 备份与回滚 | 覆盖前必备份（同秒不撞名）；记下原始文件是否存在；卸载优先整份还原 | observed |
| 引擎探测与能力矩阵 | 设了的 env 校验路径真实性；缺引擎只把对应任务族标成受限 | observed |
| 断言式自检 | V1–V6 + T1–T3：注册 / 指纹 / 命令可解析 / 版本一致 / 引擎真实 / 必需引擎覆盖度 | observed |
| 端到端探针 | 按配置真起服务，走 MCP 握手，让服务自报工具清单与 Ghidra 可用性 | observed（本机 229 工具、Ghidra 12.1.4 available、8 项自检 ok） |
| 从宿主现有注册里**发现**入口与引擎 | 本机已接好（哪怕不是本套件写的）时，不再误报「入口缺失、引擎全未设置」 | observed |
| 现成注册只 WARN 不判 FAIL | 认出「有一条同 id 但不是本套件写的」→ 提示不必安装，判定仍可 PASS | observed |
| 写盘护栏 | 调用方给 `mustBeInside` 时，目标落在范围外一律拒绝写 | observed |
| 通用 stdio 片段 | 任何 MCP 客户端都能贴 | observed |

## 5. 做不到什么 / What it does NOT do

1. **不含 REA 本体，不捆绑任何引擎，不捆绑上游技能文件。** 许可证与体积决定的；获取方式在 `NOTICE` 里写清。
   Contains no REA code and bundles no engines or upstream skill files.
2. **不下载 / 不安装 / 不升级** Ghidra、JDK、JADX、Wireshark、WABT、sigrok、Binwalk、Unblob、Hopper、IDA。这些是使用者自己的决定与代价；本包只探测并报告。
   It will not fetch, install or upgrade any analysis engine — those are yours to obtain; the kit only probes and reports.
3. **不改宿主二进制、不改宿主其它配置。** 除 `--host <upstream-client>` 时由**上游 setup** 写注册（且需你确认）。
   No host binaries, no unrelated host config.
4. **不撤销由上游 setup 写的注册。** 那不是本套件写的字节；只给出撤销路径。
   It does not undo registrations written by upstream `setup`.
5. **不声称「工具一定在会话里出现」。** 断言全绿 ≠ 会话可用：脚本能证明「这份配置起得来、工具真在服务里」，宿主会话有没有挂上，要宿主重启后由工具清单证明。
   All-green assertions ≠ a usable session. Host tool visibility is proven only by the host's own tool list after a restart.
6. **引擎只探测路径存在性，不验证可运行。** Ghidra 装错版本仍会过 V5，真正的失败发生在调用时。
   Engines are checked for path existence only; a wrong engine version still passes V5 and fails at call time.
7. **不联网上报。** 唯一联网是你主动跑 `install` / `doctor` 时由 npm 按锁定版本取上游包。`npx` 模式需要网络与 npm；离线机器必须用 `--rea-dir` / `--rea-entry`。
   No telemetry. The only network use is npm fetching the pinned upstream when you run `install`/`doctor`; offline machines need `--rea-dir` / `--rea-entry`.
8. **不做任何逆向分析本身，也不提供任何具体目标的攻击方案。** 它接工具、验通路；打谁、能不能打由你和你的授权决定。
   It performs no reverse engineering itself and supplies no attack plan against any specific target — it wires tools and verifies the channel.
9. **上游支持的客户端清单会随版本变化。** 表里 15 个 client id 来自 `_upstream.pinnedVersion` 对应版本，升版要同步核对（documented）。

## 6. 写盘清单 / Disk footprint

| 路径 Path | 何时写 When | 卸载时 On uninstall |
|---|---|---|
| `<DSH_HOME>/cordis.patch.yml` | 安装（追加/更新我们那段） | 有原始快照→整份还原；无快照→只摘我们那段 |
| `<DSH_HOME>/cordis.patch.yml.bak-rea-kit-<stamp>` | 安装（已有文件时） | 状态可用时保留；状态缺失时清理 |
| `<DSH_HOME>/.rea-kit/state.json` + `original-cordis.patch.yml` | 首次安装 | 删除 |
| TRAE `<userData>/User/mcp.json` | `--host trae` 安装（写前备份、幂等短路） | 还原 |
| 其它宿主配置 | **不写**（除上游 setup 代写，且需你确认） | 不由本套件撤 |

无守护进程、无自启动项、无计划任务。读取范围：目标宿主配置文件、`package.json`、引擎 env 的存在性（不读引擎内容）。
No daemon, no autostart, no scheduled tasks. Reads: the target host's config file, `package.json`, and engine env presence (never engine contents).

## 7. 已知限制（含一次真实事故）/ Known limits, honestly

- **一次真实事故（已修并有断言）**：`dshHome()` 原先让环境变量 `DSH_HOME` 压过显式传入的 home 参数，导致自检把测试内容写进了本机**真实**配置。现已改为「显式参数 > 环境变量 > 默认」，并加了 `mustBeInside` 护栏与 `real-config-untouched` 断言（逐字节比对真实配置文件前后不变）。当事文件已按原样还原。
- **TRAE 注册点曾判错**：早先判成「只有界面、没有可靠文件形态」是**错的**——注册点一直在 `<userData>/User/mcp.json`（从 TRAE 1.107.1 bundle 读到 `joinPath(userSettingsResource, '..', 'mcp.json')`，并本机实装验证）。`~/.trae-cn/mcps/` 是按会话的运行期产物，不是注册点。
- 上游客户端清单随版本变化（见第 5.9）；本包表里 15 个 id 对应 `_upstream.pinnedVersion`。

An honesty note: this kit records its own past bug (an env-var precedence mistake that wrote self-test content into a real config) together with the guard and byte-exact assertion that now prevent it, plus a corrected wrong conclusion about TRAE's registration point. Read [`docs/CAPABILITY.md`](docs/CAPABILITY.md) §6 before troubleshooting.

## 8. 安全与隐私 / Safety & privacy

- **写面明确**：只写目标宿主的 MCP 配置文件，写前必备份，卸载优先还原；不碰宿主安装目录。
- **不浮动版本**：所有取码动作锁 `_upstream.pinnedVersion`。原因：MCP 工具清单与输入 schema 会随版本漂移，浮动版本会让 agent 的调用准备与文档失配、出问题无法复现。升级 = 改字段 → 重跑 `verify` 与 `status`。
- **发布硬闸**：`scripts/scrub.mjs` 拦绝对路径、用户名、IP、token 样式串、数据库/日志/截图/备份文件——不过就不出包。这类套件天生会读宿主配置，而宿主配置里常有真实路径、机器名，个别宿主还有 token，所以这道闸是必需的。
- **装完必做两件事**：① 完全重启该宿主（不是 reload window，MCP 子进程要重起）；② 新会话里确认工具清单出现 `rea` 族工具——没出现就去查宿主的 MCP 启动错误，**别重复安装**。

## 9. 免责声明 / Disclaimer & License

- **AS-IS，无任何担保。** 本套件是接线与体检脚本；它不担保任何宿主一定能加载、任何引擎一定能跑、任何任务一定能完成。在法律允许的最大范围内，作者不对使用本套件造成的任何损失负责。
- **不代为授权。** 本包不改变任何分析引擎的行为，不代为下载引擎，**也不代为授权对任何商业软件或第三方系统的逆向**。使用者需自行确认其分析目标所在地的法律、目标系统的所有权或授权状态，以及所安装引擎的许可条款。
- **只对你有权分析的样本使用。** 把 REA 接到别人机器、别人账号、别人服务上属于越界；本包不提供任何绕过他人防护、凭据获取或隐蔽访问的能力。
- **上游独立。** `rea-agents`（上游：<https://github.com/morluto/rea>）按其**自身许可证**分发，本包不含其源码；上游版本、许可证条款与工具行为由上游决定，本包不代为担保。Ghidra、Hopper、IDA、JADX、Wireshark 等商标与版权归各自所有者。
- **服务条款自负。** 你在哪个宿主里注册、用哪档模型、是否触发某平台的自动化条款，由你判断与负责。
- **许可。** 本包代码与文档 MIT（见 `LICENSE`）。署名见文末。

**Provided as-is with no warranty of any kind.** This kit wires and verifies; it does not guarantee that any host will load anything, that any engine will run, or that any task will complete. To the maximum extent permitted by law, the authors are not liable for any loss arising from its use.
**No authorization is granted here.** The kit does not alter any engine's behaviour, does not download engines on your behalf, and does not authorize reverse engineering of any commercial software or third-party system. You are responsible for confirming applicable law, your ownership of or authorization for the target, and the license terms of whichever engines you install. **Use it only on samples you are entitled to analyze**; wiring REA against someone else's machine, account, or service is out of bounds, and this package provides no capability for evading others' protections, obtaining credentials, or gaining covert access.
**Upstream is separate.** `rea-agents` (upstream: <https://github.com/morluto/rea>) is distributed under its own license; this kit ships none of its source and does not warrant upstream behaviour. Ghidra, Hopper, IDA, JADX, Wireshark and other names belong to their owners. **Terms of service of your host and model provider remain your responsibility.** Code and docs: MIT.
