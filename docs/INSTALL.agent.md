# 安装手册（Agent 阅读）

> 给 agent 执行的流程。每步都有**判据**与**回滚**。
> 约束：不要把本机绝对路径、用户名、机器名、token 写进任何文件或转述给第三方；示例一律用占位符。

---

## 任务目标

在目标机器上把上游 `rea-agents`（MCP 服务）注册进使用者正在用的 agent 宿主，并让「注册 / 入口 / 引擎」三环各自可验证、可回滚。

## 硬约束（先读这段）

1. **写盘面只有一个**：`<DSH_HOME>/cordis.patch.yml`（默认 `~/.dsh/cordis.patch.yml`），且只加带 `# rea-kit:` 标记的那一段。其它宿主的配置由上游 setup 自己写，本套件不代笔。
2. **不得覆盖别人写的同 id 注册**：`install.mjs` 检测到 foreign 条目会返回 `conflict` —— 停下来报告，不要改用别的工具硬写。
3. **不得下载引擎**：Ghidra / JDK / JADX / Wireshark / WABT / sigrok 一律「探测并报告」，不安装、不升级。
4. **不得浮动版本**：任何获取上游代码的动作都必须带锁定版本（读 `package.json` 的 `_upstream.pinnedVersion`）。
5. **不得把本机路径写进产物**：`snippet.mjs` / `status.mjs` 的输出含真实路径，只贴进宿主配置，不存文件、不进日志、不复述给第三方。
6. **上游 setup 之前必须先 `--dry-run`**，把要写的路径与备份列出来，取得使用者明确同意后才带 `--yes` 执行（它会替换上游自带的技能文件）。
7. 不可逆动作（删文件、改他人权威配置、花钱、对外发送）之前先说明再等确认。

## 步骤

### 1 体检（只读）

```bash
node scripts/preflight.mjs
```

判据：结论不是 `NO-GO`。`NO-GO` 时按 FAIL 项处理（Node 版本 / 入口不存在 / 引擎路径无效），不要继续写入。

### 2 决定宿主

```bash
node scripts/status.mjs --json
```

判据：`hosts.present` 里出现 `dsh` → 走 own 路线；只有上游支持的客户端 → 走 upstream；出现 `trae` → 走 manual（贴配置），**不要**往 `~/.trae-cn/mcps/` 写任何东西（那是按会话的目录，不是注册点）。

### 3 预览安装

```bash
node scripts/install.mjs --host dsh --dry-run
node scripts/install.mjs --host codex --dry-run   # 上游路线：只跑 dry-run 计划
```

判据：预览里只出现一条 `- insert:`（不能出现第二条）；`DSH 配置文件` 路径与第 2 步一致。

### 4 写入

```bash
node scripts/install.mjs --host dsh --yes
```

上游路线：审阅第 3 步打印的计划 → 向使用者转述「要改哪些文件、会替换上游技能」→ 得到同意后再跑不带 `--dry-run` 的那条。

判据：`✓ 已写入 …（created|updated）`，且没有 `conflict` / `refused`。
返回 `conflict` → 停止并报告，等使用者决定（换 `--entry-id` 或自行处理既有注册）。

### 5 断言

```bash
node scripts/verify.mjs --host dsh
```

判据：`判定：PASS`。

| FAIL | 处置 |
| --- | --- |
| V1 未注册 | 重跑第 4 步 |
| V2 指纹不一致 | 重跑第 4 步更新那一段 |
| V3 命令不可解析 | 用 `--rea-dir` / `--rea-entry` 指向真实入口，别用 npx 蒙 |
| V4 版本漂移 | 改 `_upstream.pinnedVersion` 或换入口，二选一，别混用 |
| V5 引擎路径 | 修正或删除该 env；**不要**为了让断言变绿而随便指一个目录 |

### 6 让使用者重启并确认

告知：完全重启该宿主 → 新会话里看 REA 工具是否出现。

**不要代替使用者杀进程**（可能丢掉未保存的工作）。也不要因为工具没出现就重复安装：先看宿主侧的 MCP 启动报错。

### 7 需要时补引擎

只有当使用者的目标确实需要某个引擎、而 `status.mjs` 报告它缺失时，才说明要装什么（`docs/ENGINES.md`），由使用者自己装。装完把 env 设好，重跑 `verify.mjs`。

### 8 收尾

交给使用者四项：

1. `verify.mjs` 的输出（含判定）。
2. 「重启 + 新会话确认工具清单」的提醒。
3. 现在能跑 / 需要补引擎的任务族（`status.mjs` 的能力矩阵）。
4. 撤销命令：`node scripts/uninstall.mjs --host dsh`。

## 若这份套件要再分发

```bash
node scripts/attest.mjs && node scripts/scrub.mjs && node scripts/selfcheck.mjs && node scripts/pack.mjs
```

四个都以 0 退出才算完成。`scrub` 报 FAIL 时：删除被点名内容或改写为占位符——**不要**用 `--deny-file` 把问题盖过去。

## Agent 速查

| 情况 | 动作 |
| --- | --- |
| 探测不到宿主 | 让使用者先启动一次宿主，或显式 `--host` |
| 文件里没有 `- insert:` | 安装会返回 `refused`：不猜结构，改走 manual 贴配置 |
| 同 id 但别人写的 | `conflict`：不动别人的字节，报告并等决定 |
| 需要改上游注册（codex/cursor…） | 先 `--dry-run` 出计划 → 转述 → 才 `--yes` |
| 全绿但会话里没工具 | 重启/看宿主启动错误，不重复安装 |
| 目标只要静态结构分析 | 不需要任何引擎，直接开工 |

---

署名：406464 — 大肥鱼 @ DeepSeek Harness
