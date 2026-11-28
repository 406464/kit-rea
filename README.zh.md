# rea-kit

**把 REA（逆向工程 MCP 工具族，上游 npm 包 `rea-agents`）接进你正在用的 agent 宿主，并证明它真接上了。**
接线与体检脚本 + 两份手册。先**发现**本机已有的接法（入口与引擎变量从宿主注册里读），发现不了才按锁定版本去取；**对不是它写的注册只报告、不改写**。

[English](README.md) · **简体中文**

> 不是 REA 本体：不含 REA 二进制、不捆绑任何引擎（Ghidra / Hopper / JADX / TShark…）、不改宿主二进制、不联网上报。

---

## 0. 名字

| 用途 | 名字 |
|---|---|
| GitHub 仓库 | **`kit-rea`** |
| npm 包名 | **`@bb406/rea-kit`**——裸名 `rea-kit` 被 npm 以「与既有包 `reakit` 过于近似」拒了，作用域名是 npm 自己给的建议 |
| CLI / 目录名 | `rea-kit`（`npx @bb406/rea-kit`，全局装完命令仍是 `rea-kit`） |
| 上游本体（不在本包内） | `rea-agents`，版本锁定见 `package.json → _upstream.pinnedVersion`（上游：<https://github.com/morluto/rea>） |

## 1. 为什么需要它

REA 一次注册只对一个宿主有效，而能力分三档：MCP 通道、分析引擎、宿主端的工具可见性。缺任何一环，从 agent 那边看都是「没有这个工具」，根本分不清该修哪一环。本套件把三环拆开各自验。

## 2. 支持的宿主

| 宿主 | 注册方式 | 谁负责写 |
|---|---|---|
| Claude Code / Claude Desktop / Codex / Cursor / Windsurf / Gemini CLI / opencode / Antigravity / Copilot CLI / VS Code / Devin / Command Code / Grok 系 | 上游自带 `setup --client <id>`，本包只做组织、预览（`--dry-run`）与备份 | 上游 |
| **DeepSeek Harness（DSH / Cordis）** | 追加带 `# rea-kit:<fp>` 指纹的一段 | 本包 |
| **TRAE** | 写用户级 `<userData>/User/mcp.json`（实测：MCP 列表 4→5，agent 可直接调 REA 工具；热加载，不必杀进程） | 本包 |
| 其它任何支持 stdio MCP 的客户端 | `node scripts/snippet.mjs` 吐可粘贴 JSON | 你 |

## 3. 快速上手

```bash
node scripts/preflight.mjs                      # 缺哪一环（只读；同时发现现成接法）
node scripts/install.mjs --host dsh --dry-run   # 演练：只读，不落盘
node scripts/install.mjs --host dsh             # 安装（问一次确认）
node scripts/install.mjs --host trae            # 给 TRAE 装
node scripts/verify.mjs --host dsh              # 六道断言 V1–V6（TRAE 另有 T1–T3）
node scripts/status.mjs                         # 全貌：宿主、版本、引擎、可跑的任务族
node scripts/probe-config.mjs                   # 按配置真起一个服务，让它自报工具
node scripts/uninstall.mjs                      # 回滚（优先整份还原）
node scripts/doctor.mjs                         # 拉上游自己的体检（按锁定版本取包）
node scripts/snippet.mjs                        # 给任意 stdio MCP 客户端的可粘贴 JSON
```

手册：**给人** [`docs/INSTALL.md`](docs/INSTALL.md)；**给代你安装的 agent** [`docs/INSTALL.agent.md`](docs/INSTALL.agent.md)（每步带判据与回滚）。作业法可当技能塞进任何宿主：[`skill/SKILL.md`](skill/SKILL.md)。路线选择：[`docs/ROUTING.md`](docs/ROUTING.md)。引擎与 env：[`docs/ENGINES.md`](docs/ENGINES.md)。边界与限制：[`docs/CAPABILITY.md`](docs/CAPABILITY.md)。

## 4. 能做到什么

证据等级：`observed` 本机实测 · `documented` 上游文档声明 · `unverified` 未验证。

| 能力 | 说明 | 等级 |
|---|---|---|
| 版本锁定注册 | 所有取上游代码的动作都是 `rea-agents@<pin>`，不浮动 `@latest` | observed |
| 写 DSH/Cordis 的 MCP 注册 | 只加带指纹的一段；已有 `- insert:` 就追加，**不开第二个** | observed（自检断言） |
| 拒绝覆盖别人的配置 | 同 id 但没有我们的标记 ⇒ `conflict`，一个字节都不写 | observed |
| 拒绝猜结构 | 目标文件没有 `- insert:` 列表 ⇒ `refused`，让你手工加 | observed |
| 备份与回滚 | 覆盖前必备份（同秒不撞名）；记录原文件是否存在；卸载优先整份还原 | observed |
| 引擎探测与能力矩阵 | 你设的 env 会校验路径真实性；缺引擎只把对应任务族标成受限 | observed |
| 断言式自检 | V1–V6 + T1–T3：注册 / 指纹 / 命令可解析 / 版本一致 / 引擎真实 / 必需引擎覆盖度 | observed |
| 端到端探针 | 按配置真起服务，走 MCP 握手，让它自报工具清单与 Ghidra 可用性 | observed（229 工具、Ghidra 12.1.4 available、8 项自检 ok） |
| 从现有注册里**发现**入口与引擎 | 本机已接好（哪怕不是本套件写的）时，不再误报「入口缺失、引擎全未设置」 | observed |
| 别人的注册只 WARN 不判 FAIL | 认出「同 id 但不是本套件写的」⇒ 提示不必安装，判定仍可 PASS | observed |
| 写盘护栏 | 给了 `mustBeInside` 时，落在范围外一律拒写 | observed |
| 通用 stdio 片段 | 任何 MCP 客户端都能贴 | observed |

## 5. 做不到什么

1. **不含 REA 本体、不捆绑引擎、不捆绑上游技能文件**（许可证与体积；`NOTICE` 写明获取方式）。
2. **不下载 / 不安装 / 不升级** Ghidra、JDK、JADX、Wireshark、WABT、sigrok、Binwalk、Unblob、Hopper、IDA——你的决定、你的代价；本包只探测与报告。
3. **不改宿主二进制、不改无关的宿主配置**。
4. **不撤销上游 `setup` 写的注册**：那不是本套件的字节，只给出移除路径。
5. **不声称「工具一定出现在会话里」**：断言全绿 ≠ 会话可用。本包证明配置起得来、工具真在服务里；宿主会话有没有挂上，要靠宿主重启后的工具清单。
6. **不验证引擎能否运行**：只查存在性。装错版本的 Ghidra 照样过 V5，真失败发生在调用时。
7. **不联网上报**：唯一出网是你跑 `install`/`doctor` 时 npm 按锁定版本取包。`npx` 模式需要网络；离线机器必须用 `--rea-dir` / `--rea-entry`。
8. **不做逆向分析本身，也不提供针对任何具体目标的攻击方案**：它接工具、验通路；分析什么、有没有权，由你判断。
9. **不保证上游客户端清单**：15 个 client id 来自锁定版本，升版要重新核对（documented）。

## 6. 写盘清单

| 路径 | 何时写 | 卸载时 |
|---|---|---|
| `<DSH_HOME>/cordis.patch.yml` | 安装（追加/更新我们那段） | 有快照就整份还原；没有就只摘我们那段 |
| `<DSH_HOME>/cordis.patch.yml.bak-rea-kit-<stamp>` | 安装（已有文件时） | 状态可用时保留；状态缺失时清理 |
| `<DSH_HOME>/.rea-kit/state.json` + `original-cordis.patch.yml` | 首次安装 | 删除 |
| TRAE `<userData>/User/mcp.json` | `--host trae` 安装（先备份，幂等短路） | 还原 |
| 其它宿主配置 | **从不**（除上游 `setup` 在你确认后写的） | 不由本套件撤 |

无守护进程、无自启动、无计划任务。读取：目标宿主的配置文件、`package.json`、引擎 env 的存在性（不读引擎内容）。

## 7. 已知限制（含一次真实事故）

- **一次真实事故，已修且有断言**：`dshHome()` 曾让 `DSH_HOME` 环境变量压过显式传入的 home 参数，导致自检把测试内容写进了本机真实配置。现已改为「显式参数 > 环境变量 > 默认」，并加了 `mustBeInside` 护栏与 `real-config-untouched` 断言（真实配置文件前后逐字节比对）。当事文件已按原样还原。
- **关于 TRAE 的一次错误结论，已更正**：早先判成「只有界面、没有可靠文件形态」是错的。注册点是 `<userData>/User/mcp.json`（从 TRAE 1.107.1 bundle 里读到 `joinPath(userSettingsResource, '..', 'mcp.json')`，再在本机实装验证）。`~/.trae-cn/mcps/` 是按会话的运行期产物，不是注册点。
- 上游客户端清单随版本变化（见 §5.9）。

## 8. 安全与隐私

- **写面明确**：只写目标宿主的 MCP 配置，写前必备份、卸载优先还原；不碰宿主安装目录。
- **不浮动版本**：每次取码都锁 pin。MCP 工具清单与 schema 会随版本漂移，浮动版本会让 agent 的调用准备与文档失配、出问题无法复现。升级 = 改字段 → 重跑 `verify` 与 `status`。
- **发布硬闸**：`scripts/scrub.mjs` 拦绝对路径、用户名、IP、token 样式串、数据库/日志/截图/备份——不过就不出件。这类套件天生读宿主配置，而配置里有真实路径、机器名，个别宿主还有 token。
- **装完必做两件事**：① 完全重启宿主（不是窗口 reload，MCP 子进程要重起）；② 新会话里确认 `rea` 族工具出现在工具清单。没出现就去读宿主的 MCP 启动错误，**别重装**。

## 9. 免责与许可

- **AS-IS，无任何担保。** 这些是接线与验证脚本；不担保任何宿主一定加载、任何引擎一定能跑、任何任务一定能完成。在法律允许的最大范围内，作者不对使用本套件造成的任何损失负责。
- **不代为授权。** 本套件不改变任何引擎的行为，不代为下载引擎，也不代为授权对任何商业软件或第三方系统的逆向。法律适用、目标的所有权或授权状态、所装引擎的许可条款，均由使用者自行确认。
- **只对你有权分析的样本使用。** 把 REA 接到别人的机器、账号或服务上属于越界；本包不提供规避他人防护、获取凭据或隐蔽访问的能力。
- **上游独立。** `rea-agents`（上游 <https://github.com/morluto/rea>）按其自身许可证分发；本包不含其源码，也不担保上游行为。Ghidra、Hopper、IDA、JADX、Wireshark 等名称归各自所有者。
- **宿主与模型服务的条款自负。** 代码与文档：MIT。
