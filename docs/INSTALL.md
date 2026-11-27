# 安装手册（人类阅读）

> 套件名：**rea-kit**
> 作用：把上游 REA（npm 包 `rea-agents`，约 190 个逆向分析工具）接进你正在用的 agent 宿主，并把「引擎是否就位、注册是否可用」变成可验证、可回滚的步骤。
> 本手册不含任何特定机器的信息；所有路径都是占位写法。

---

## 0. 先理解三个环节

REA 能不能用，取决于三件事**各自**成立：

1. **MCP 注册**：宿主里有没有一条 `rea` 的 stdio 服务。缺了，agent 根本看不到工具。
2. **启动入口**：那条服务指向的代码从哪来——本机已装的 `rea-agents`，还是按锁定版本 `npx` 获取。
3. **分析引擎**：Ghidra / JDK / JADX / TShark / WABT 等。**缺引擎只影响需要它的任务族**：静态类任务（ASAR、归档清单、PE/ELF 结构表、Go/Rust 元数据、崩溃报告、SQLite…）不需要任何原生引擎。

常见的误判是把三者混成一句「REA 用不了」。`rea-kit` 把它们拆成独立断言，逐条给结论。

## 1. 前置条件

- Node.js ≥ 18（脚本需要）
- 需要 `npx` 兜底时要有 npm；离线机器请先在别处装好 `rea-agents`，再用 `--rea-dir` / `--rea-entry` 指过来
- 想跑哪类任务就备哪类引擎；本套件**不会**代你下载任何引擎

先体检（只读）：

```bash
node scripts/preflight.mjs
```

结论是 `GO` / `GO-WITH-CAUTION` / `NO-GO` 三档，NO-GO 时先处理标 FAIL 的项。

## 2. 安装

```bash
# 演练：只读，不落盘
node scripts/install.mjs --host dsh --dry-run

# 实际安装（会问一次确认）；给 TRAE 装就换 --host trae
node scripts/install.mjs --host dsh
node scripts/install.mjs --host trae

# 非交互环境
node scripts/install.mjs --host dsh --yes
```

`--host` 可选值：

| 值 | 谁写盘 | 说明 |
| --- | --- | --- |
| `dsh` | **本套件** | 写 `~/.dsh/cordis.patch.yml` 的 `- insert:` 列表，只加自己那一条，带标记与指纹 |
| `claude_code` `codex` `cursor` `vscode` `windsurf` `gemini_cli` `opencode` `antigravity` `copilot_cli` `claude_desktop` `devin` `commandcode` `grok_build` `omp` | **上游自带 setup** | 本套件先跑 `--dry-run` 把上游的计划打给你看，你确认后才带 `--yes` 执行 |
| `trae` | **本套件** | 写 TRAE 的用户级 MCP 配置：`<userData>/User/mcp.json`（例如 `%APPDATA%` 下 `Trae CN/User/mcp.json`）。路径来自 TRAE 1.107.1 bundle 里的 `joinPath(userSettingsResource, '..', 'mcp.json')` |
| `trae-project` `generic` | **不写盘** | 工作区级落在 `<项目>\.trae\mcp.json`，要显式指定才写；其它客户端给可粘贴片段 |

**TRAE 的两条补充事实（本机实测）**：

- `~/.trae-cn/mcps/` 下是按会话的目录（`s_<会话>/…/mcp_*`），那是**运行期产物**，不是注册点，别往那里写。
- 配置**热加载**：本机只关窗口（进程仍在）再重开，MCP 列表就从 4 变 5、新服务直接可用。所以「必须完全重启」降级为保险做法；面板里看不到就先回该页刷新，再考虑重启。
- 用 `--trae-user <目录>` 可以指定别的发行版（`TRAE SOLO CN` 等）。

## 3. 自检

```bash
node scripts/verify.mjs --host dsh   # TRAE 用 --host trae
```

断言：

| 断言 | 判据 |
| --- | --- |
| V1 注册已写入 | 配置里有带 `# rea-kit:` 标记的那一段 |
| V2 配置指纹一致 | 标记里的指纹 == 当前配置算出的指纹（不一致＝入口或引擎环境变了，重装即可更新） |
| V3 启动命令可解析 | `command` 与入口文件真实存在；npx 模式则要求 npm 可用 |
| V4 版本锁定一致 | 本机已装版本与套件锁定的 `pinnedVersion` 不符会 FAIL（防止文档与工具清单错配） |
| V5 引擎路径真实 | 设了的引擎变量必须真的指到东西 |
| T1–T3（`--host trae`） | TRAE 用户级 `mcp.json` 里有 `rea`、指纹一致、`command`/入口真实存在、`type=stdio` |
| V6 必需引擎覆盖度 | 未设置的必需项只列成信息，不算失败 |

**V1–V6 全绿只证明配置与本机条件成立**。要把「起得来、工具真在里面」这一环也变成可验证的，跑 `node scripts/probe-config.mjs`：它按配置里的定义**真起一个服务**，走 MCP 握手，让服务自己报工具清单与引擎可用性——这一步不需要打开宿主界面。

至于「宿主会话里能不能看到工具」，仍要宿主侧加载（TRAE 实测：重开窗口即可，不必杀进程）。

## 4. 全景与上游体检

```bash
node scripts/status.mjs          # 宿主 / 启动方式 / 注册 / 引擎 / 现在能跑哪类任务
node scripts/doctor.mjs          # 调上游自带的 doctor（只读）
node scripts/probe-config.mjs              # 端到端探针：按配置真的起一个服务，让它自报工具与引擎
node scripts/doctor.mjs --client codex
node scripts/snippet.mjs         # 生成可粘贴的 JSON + YAML 片段
```

`snippet.mjs` 的输出含本机绝对路径——**只用于贴进配置，不要转存、不要分享**。

## 5. 排障

| 现象 | 大概率原因 | 处理 |
| --- | --- | --- |
| `V1 FAIL 注册已写入` | 没装、或装到了别的宿主 | `node scripts/status.mjs` 看探测到的是哪个；用 `--host` 明确 |
| `V2 FAIL 指纹不一致` | 换了 REA 入口版本，或改了引擎 env | 重跑 `install.mjs`（它会用新配置更新那一段，旧内容留备份） |
| `V3 WARN 没有 npm` | 想用 npx 但环境里没 npm | 先装好 `rea-agents`，再用 `--rea-dir <目录>` 指过去 |
| `V4 FAIL 版本漂移` | 本机装的 `rea-agents` 与套件锁定版本不同 | 二选一：改 `package.json` 的 `_upstream.pinnedVersion`，或换 `--rea-entry` 指到匹配的那份 |
| `V5 FAIL 引擎路径` | 环境变量指向不存在的目录 | 修正或删除该变量；没引擎只是少了任务族，不是坏了 |
| 注册齐、断言全绿，但会话里没有 REA 工具 | 宿主没重载 / 客户端有自己的审批 | 先回 MCP 管理页刷新（TRAE 实测会热加载）；不行再完全重启该宿主；看宿主侧 MCP 启动报错，而不是重复安装 |
| 上游 setup 失败 | 客户端不被上游支持，或路径权限 | 用 `--host generic` + `snippet.mjs` 手工贴 stdio 配置 |
| 想退回 | — | `node scripts/uninstall.mjs --host dsh`（有原始快照就整份还原，没有就只摘掉我们那段） |

## 6. 卸载

```bash
node scripts/uninstall.mjs --host dsh --dry-run
node scripts/uninstall.mjs --host dsh
# TRAE：
node scripts/uninstall.mjs --host trae
```

行为：

- 有原始快照 → 还原整份 `cordis.patch.yml`（你原来有什么就是什么）。
- 没快照 → 只摘掉带 `# rea-kit:` 标记的那一段，**其它 MCP 条目一个字节都不动**。
- 状态文件缺失且无法判定来源时：只摘标记段，绝不删整个文件。
- 由上游 setup 写的注册（codex / cursor / …）**不由本套件撤销**——那不是我们写的字节。手册里给出撤销路径。

## 7. 你要把这套件给别人用

分发前：

```bash
node scripts/attest.mjs     # 署名
node scripts/scrub.mjs      # 隐私扫描：任何绝对盘符路径 / 用户名 / IP / 凭据 / 备份文件 都会 FAIL
node scripts/selfcheck.mjs  # 假宿主全链路 + 正反判据
node scripts/pack.mjs       # 三关不过就不出包
```

必须转达给对方的三条：

1. **本包不含 REA 本体**：代码按锁定版本从 npm 获取，或复用你本机已装的入口。上游许可证自行核对（见 `NOTICE`）。
2. **引擎要么已有、要么自己装**：本包不代下载 Ghidra / JDK / JADX / Wireshark 等。
3. **宿主配置里常有本机路径**：`snippet.mjs` 与 `status.mjs` 的输出含真实路径，别截图发群里；包内的 `scrub` 闸就是为这条设计的。

想让额外字符串也被拦下：`node scripts/scrub.mjs --deny-file 黑名单.txt`（每行一条）。

---

署名：406464 — 大肥鱼 @ DeepSeek Harness
