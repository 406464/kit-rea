# 能力与边界

> 证据等级：**observed** = 本机实测；**documented** = 上游文档声明；**unverified** = 未验证。

---

## 1. 本套件做什么

| 能力 | 说明 | 证据 |
| --- | --- | --- |
| 版本锁定的注册 | 所有获取上游代码的动作都带 `rea-agents@<pin>`，不浮动 | observed（`lib/config.mjs` + 自检 S2） |
| 写 DSH/Cordis 的 MCP 注册 | 只加带 `# rea-kit:<fp>` 标记的一段；已有 `- insert:` 列表上追加，**不开第二个** | observed（自检 S3 断言「`- insert:` 必须出现 1 次」） |
| 拒绝覆盖别人的配置 | 同 id 但没有我们的标记 → 返回 `conflict`，一个字节都不写 | observed（自检 S4 `never-overwrite-foreign`） |
| 拒绝猜结构 | 目标文件里没有 `- insert:` 列表 → 返回 `refused`，让使用者手工加 | observed（自检 S4 `refuses-unknown-structure`） |
| 备份与回滚 | 每次覆盖前备份（同一秒内不撞名）；首次安装前记下原始文件是否存在；卸载优先整份还原 | observed（自检 S4 `unique-backups`、`restores-original-file`） |
| 引擎探测与能力矩阵 | 设了的 env 校验路径真实性；缺引擎只把对应任务族标成受限 | observed（自检 S5） |
| 断言式自检 | V1–V6 + T1–T3（TRAE）：注册 / 指纹 / 命令可解析 / 版本一致 / 引擎真实 / 必需引擎覆盖度 | observed（`scripts/verify.mjs`） |
| 端到端探针 | 按配置真起一个服务，走 MCP 握手，让服务自报工具清单与 Ghidra 可用性 | observed（本机：229 工具、Ghidra 12.1.4 available、8 项自检 ok） |
| 上游编排 | 对上游支持的客户端先 `setup --dry-run` 出计划，同意后才 `--yes` | documented（上游自带 setup） |
| 通用 stdio 片段 | 任何 MCP 客户端都能贴 | observed（`scripts/snippet.mjs`） |
| 从宿主现有注册里**发现**入口与引擎 | 本机已把 REA 接好（哪怕不是本套件写的）时，套件不再报「入口缺失、引擎全未设置」 | observed（本机：`registered` + 三个引擎变量取自注册 env） |
| 现成注册只 WARN 不判 FAIL | `verify` 认出「有一条同 id 但不是本套件写的」→ 提示不必安装，判定仍可 PASS | observed（自检 S12） |
| 写盘护栏 | 调用方给出 `mustBeInside` 时，目标落在范围外一律拒绝写 | observed（自检 S4 `guard-refuses-outside*`、`real-config-untouched`） |

## 2. 本套件不做什么

| 不做 | 原因 |
| --- | --- |
| 不捆绑 `rea-agents`、不捆绑任何引擎、不捆绑上游技能文件 | 许可证与体积；`NOTICE` 里写清获取方式 |
| 不下载 / 安装 / 升级 Ghidra、JDK、JADX、Wireshark、WABT、sigrok、Binwalk、Unblob、Hopper、IDA | 这些是使用者自己的决定与代价 |
| 不改宿主二进制、不改宿主其它配置 | 可逆性与责任边界 |
| 不撤销由上游 setup 写的注册 | 那不是本套件写的字节；只给出撤销路径 |
| 不声称「工具一定在会话里出现」 | 那要宿主重启后由工具清单证明；脚本证明不了 |
| 不联网上报 | 唯一联网是你主动跑 npx / doctor 时按锁定版本取包 |

## 3. 运行期行为

- **写盘**：只在 `install.mjs` / `uninstall.mjs` 时发生；写前必备份。
- **常驻**：无守护进程、无自启动项、无计划任务。
- **读取**：读目标宿主的配置文件与 `package.json`；探测引擎 env 的存在性（不读引擎内容）。
- **网络**：`install`/`doctor` 在需要时经 npm 按锁定版本取上游包；除此之外零出网。

## 4. 写盘清单

| 路径 | 何时写 | 卸载时 |
| --- | --- | --- |
| `<DSH_HOME>/cordis.patch.yml` | 安装（追加/更新我们那段） | 有原始快照→整份还原；无快照→只摘我们那段 |
| `<DSH_HOME>/cordis.patch.yml.bak-rea-kit-<stamp>` | 安装（已有文件时） | 状态可用时保留；状态缺失时清理 |
| `<DSH_HOME>/.rea-kit/state.json` + `original-cordis.patch.yml` | 首次安装 | 删除 |
| 其它宿主的配置 | **不写**（除 `--host <upstream-client>` 时由上游 setup 写，且需你确认） | 不由本套件撤 |

## 5. 装完必做的两件事

1. 完全重启该宿主（不是reload window —— MCP 子进程要重起）。
2. 新会话里确认工具清单出现 `rea` 族工具。**没出现就去查宿主的 MCP 启动错误，别重复安装**。

## 6. 已知限制

- **一次真实事故（已修并有断言）**：`dshHome()` 原先让环境变量 `DSH_HOME` 压过显式传入的 home 参数，导致自检把测试内容写进了本机真实配置。现已改为「显式参数 > 环境变量 > 默认」，并加了 `mustBeInside` 护栏与 `real-config-untouched` 断言（逐字节比对真实配置文件前后不变）。当事文件已按原样还原。
- 上游支持的客户端清单会随版本变化；本包表里 15 个 client id 来自 `_upstream.pinnedVersion` 对应版本，升版要同步核对（**documented**）。
- TRAE 的用户级 MCP 注册点是 `<userData>/User/mcp.json`，工作区级是 `<项目>/.trae/mcp.json`（**observed**：从 TRAE 1.107.1 bundle 里读到 `joinPath(userSettingsResource, '..', 'mcp.json')`，并在本机实装：写入后 MCP 列表 4→5，agent 成功调用 `inspect_pe_imports` 拿回真实导入表）。早先把它判成「只有界面、没有可靠文件形态」是**错的**——`~/.trae-cn/mcps/` 确实是按会话的运行期产物，但注册点一直在 `User/mcp.json`。
- TRAE 会**热加载**该文件：本机只关窗口（进程未退出）再重开就生效。文档里「必须完全重启」是保险说法，不是必要条件。
- `npx` 模式需要网络与 npm；离线机器必须用 `--rea-dir` / `--rea-entry`。
- 断言全绿 ≠ 会话可用：`probe-config.mjs` 能证明「这份配置起得来、工具真在服务里」，但**宿主会话有没有把它挂上**仍要宿主侧确认（TRAE 实测重开窗口即热加载，不必杀进程）。
- 引擎只探测路径存在性，不验证可运行（Ghidra 装错版本仍会过 V5，真正失败发生在调用时）。

## 7. 与其它套件的关系

`rea-kit` 只管「把 REA 接进来并验通」。逆向作业本身的路线选择（先看什么、什么时候用运行时观测、怎么记证据）见 `docs/ROUTING.md` 与 `skill/SKILL.md`。

---

署名：406464 — 大肥鱼 @ DeepSeek Harness
