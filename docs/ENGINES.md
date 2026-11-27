# 引擎与环境变量

> 规则：本套件**只探测、只报告**。要装什么由你自己决定并自己装。
> 缺某个引擎，只会让**需要它的任务族**不可用；静态类任务一个引擎都不需要。

---

## 1. 环境变量对照

| 变量 | 必需性 | 解锁什么 | 判定方式 |
| --- | --- | --- | --- |
| `GHIDRA_INSTALL_DIR` | 必需（原生深分析） | 伪代码、反汇编、函数档、调用图 | `support/analyzeHeadless.bat`（Windows）或 `support/analyzeHeadless` 存在 |
| `JAVA_HOME` | 必需（Ghidra / JADX 的运行时） | 上面两者的启动 | `bin/` 目录存在 |
| `REA_JADX_MCP_JAR` | 必需（Android APK 代码） | 类/方法/字段、incoming 引用追踪 | 路径存在且以 `.jar` 结尾 |
| `REA_TSHARK_COMMAND` | 必需（抓包字段读取） | 按字段/过滤器读已存 pcap | 路径存在 |
| `REA_CAPINFOS_COMMAND` | 必需（抓包总览） | pcap/pcapng 概览与地址/SNI/协议汇总 | 路径存在 |
| `REA_SIGROK_COMMAND` | 必需（信号录音） | 逻辑分析仪录音解码 | 路径存在 |
| `REA_WABT_BIN_DIRECTORY` | 必需（WebAssembly） | WASM 校验、段表、WAT | 目录存在 |
| `REA_ADB_PATH` | 必需（设备侧观测） | 列设备/包、logcat、截图、bugreport | 路径存在 |
| `REA_APKTOOL_COMMAND` | 必需（APK 资源解码） | 解码资源表与 manifest | 路径存在 |
| `REA_BROWSER_EXECUTABLE` | 必需（JS 导入解析） | 受控 Chromium 解 ES import | 路径存在 |
| `REA_KUNA_COMMAND` | 可选 | 过程清单/伪代码/反汇编走缓存导出（替代 Ghidra 冷启动） | 路径存在 |
| `HOPPER_BIN` | 可选（仅 macOS） | Hopper 提供者的原生分析 | 上游自行判定 |

另有若干资源上限类变量（`REA_*_MAX_INPUT_BYTES`、超时、worker 堆等），只在需要处理超大样本时再设；本套件不猜默认值。

## 2. 没有引擎也能跑的任务族

这些只需要 MCP 通道本身：

1. ASAR / 已解包 JavaScript 应用的结构重建、路由候选、导出形状比较
2. 归档与包成员清单（ZIP / APK / IPA / MSIX / AppX / DMG / PyInstaller 外壳）与逐文件哈希
3. PE 导入表、导出表、资源树、Authenticode 证书表、TLS callbacks / load config
4. ELF note 表（build-id、ABI tag）、ELF 动态符号导出
5. Go / Rust 内嵌构建与依赖元数据
6. IL2CPP `global-metadata.dat` 表；CPython `.pyc`；Erlang BEAM 容器
7. Apple `.ips` 崩溃报告；Linux ELF core（离线，不接活进程）
8. SQLite 快照结构与采样（需要够新的 Node：24.15+ 或 26+）
9. 证据台账、跨版本比较、残留未知项跟踪与验证

## 3. 需要补引擎才有结果的

| 想做什么 | 至少需要什么 |
| --- | --- |
| 原生二进制的伪代码 / 反汇编 / 调用图 | `GHIDRA_INSTALL_DIR` + `JAVA_HOME`（或 Kuna / Hopper / IDA 提供者，另配） |
| Android APK 的类与方法分析 | `REA_JADX_MCP_JAR` + `JAVA_HOME` |
| 报文 / 抓包分析 | `REA_TSHARK_COMMAND` + `REA_CAPINFOS_COMMAND`（且需要 Linux 侧 prlimit 或 Windows Job Objects） |
| 逻辑分析录音 | `REA_SIGROK_COMMAND`（Linux） |
| WASM 校验与 WAT | `REA_WABT_BIN_DIRECTORY` |
| 设备侧观测（列包、logcat、截图、bugreport） | `REA_ADB_PATH` |
| APK 资源解码 | `REA_APKTOOL_COMMAND` |
| JS 模块导入解析（受控 Chromium） | `REA_BROWSER_EXECUTABLE` |

## 4. 装完引擎后

```bash
node scripts/status.mjs      # 看引擎行是否从 unset 变 ok
node scripts/verify.mjs --host dsh   # V5/V6 复核
node scripts/doctor.mjs      # 上游自己的可用性判断
```

## 5. 版本纪律

上游某些能力对**引擎版本**有硬要求（例如解码器、抓包工具、WABT、sigrok 的具体版本）。本套件只检查「路径存在」，不检查版本对不对——版本不符时故障会发生在真正调用的那一刻，报错里通常会点名依赖。所以：

- 报错点名某个工具版本 → 按它说的版本装，别猜。
- 不确定就先 `node scripts/doctor.mjs`，它给出的可用性结论比我们的路径探测更接近真实。

---

署名：406464 — 大肥鱼 @ DeepSeek Harness
