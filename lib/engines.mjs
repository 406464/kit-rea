/**
 * 引擎探测与「哪类任务现在能跑」的判定。
 *
 * 纪律：只探测、只报告，不下载、不安装、不猜。
 * 缺引擎只影响需要它的任务族，静态类任务不需要任何原生引擎。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * REA 认识的引擎环境变量。
 * required = 没有它该类任务直接不可用；optional = 有则增强
 */
export const ENGINE_ENV = [
  { name: 'GHIDRA_INSTALL_DIR', kind: 'required', unlocks: '原生二进制深分析（伪代码、反汇编、函数档）', probe: (v) => fs.existsSync(path.join(v, 'support', 'analyzeHeadless.bat')) || fs.existsSync(path.join(v, 'support', 'analyzeHeadless')) },
  { name: 'JAVA_HOME', kind: 'required', unlocks: 'Ghidra 与 JADX 的运行时', probe: (v) => fs.existsSync(path.join(v, 'bin')) },
  { name: 'REA_JADX_MCP_JAR', kind: 'required', unlocks: 'Android APK 代码（类/方法/引用）', probe: (v) => fs.existsSync(v) && v.toLowerCase().endsWith('.jar') },
  { name: 'REA_TSHARK_COMMAND', kind: 'required', unlocks: '报文抓包字段读取（Wireshark 4.x）', probe: (v) => fs.existsSync(v) },
  { name: 'REA_CAPINFOS_COMMAND', kind: 'required', unlocks: '抓包文件总览（pcap/pcapng）', probe: (v) => fs.existsSync(v) },
  { name: 'REA_SIGROK_COMMAND', kind: 'required', unlocks: '逻辑/信号录音解码', probe: (v) => fs.existsSync(v) },
  { name: 'REA_WABT_BIN_DIRECTORY', kind: 'required', unlocks: 'WebAssembly 校验与 WAT', probe: (v) => fs.existsSync(v) },
  { name: 'REA_ADB_PATH', kind: 'required', unlocks: 'Android 设备侧观测（adb）', probe: (v) => fs.existsSync(v) },
  { name: 'REA_APKTOOL_COMMAND', kind: 'required', unlocks: 'APK 资源解码', probe: (v) => fs.existsSync(v) },
  { name: 'REA_BROWSER_EXECUTABLE', kind: 'required', unlocks: 'JS 模块导入解析用的受控 Chromium', probe: (v) => fs.existsSync(v) },
  { name: 'REA_KUNA_COMMAND', kind: 'optional', unlocks: 'Kuna 提供者：过程清单/伪代码/反汇编走缓存导出', probe: (v) => fs.existsSync(v) },
  { name: 'HOPPER_BIN', kind: 'optional', unlocks: 'Hopper 提供者（macOS）', probe: () => false },
];

/**
 * 不依赖任何外部引擎就能做的任务族——文档要写清这条，
 * 免得宿主里没装 Ghidra 就以为整套 REA 不可用。
 */
export const ENGINE_FREE_FAMILIES = [
  'ASAR / 已解包 JavaScript 应用的结构重建与路由候选',
  '归档与包成员清单（ZIP/APK/IPA/MSIX/DMG/PyInstaller）与逐文件哈希',
  'PE 导入表 / 导出表 / 资源树 / 证书表 / load config（无 SDK 依赖）',
  'ELF note 表 / 动态符号导出',
  'Go 与 Rust 内嵌构建元数据',
  'IL2CPP global-metadata.dat 与 .pyc / BEAM / WASM 结构解析（WASM 需 WABT）',
  'Apple .ips 崩溃报告解析',
  'SQLite 快照结构（需 Node 24.15+ / 26+ 原生 SQLite）',
  '证据台账、比较、残留未知项管理',
];

export function detectEngines(env = process.env) {
  const rows = [];
  for (const e of ENGINE_ENV) {
    const value = env[e.name];
    if (!value) {
      rows.push({ name: e.name, kind: e.kind, state: 'unset', unlocks: e.unlocks, value: null });
      continue;
    }
    let ok = false;
    try {
      ok = e.probe(value);
    } catch {
      ok = false;
    }
    rows.push({ name: e.name, kind: e.kind, state: ok ? 'ok' : 'bad-path', unlocks: e.unlocks, value });
  }
  return rows;
}

/**
 * 给出「现在能跑的任务族」与「需要补哪个引擎」的可执行结论。
 */
export function capabilityMatrix(engines) {
  const missingRequired = engines.filter((e) => e.kind === 'required' && e.state === 'unset');
  const broken = engines.filter((e) => e.state === 'bad-path');
  const has = (name) => engines.some((e) => e.name === name && e.state === 'ok');
  const gated = [];
  if (!has('GHIDRA_INSTALL_DIR')) gated.push({ family: '原生二进制深分析（Ghidra 路线）', need: 'GHIDRA_INSTALL_DIR + 可用的 Ghidra' });
  if (!has('JAVA_HOME')) gated.push({ family: 'Ghidra / JADX 启动', need: 'JAVA_HOME 指向含 bin/ 的 JDK' });
  if (!has('REA_JADX_MCP_JAR')) gated.push({ family: 'Android APK 代码分析', need: 'REA_JADX_MCP_JAR 指向 jadx-headless-mcp jar' });
  if (!has('REA_TSHARK_COMMAND') || !has('REA_CAPINFOS_COMMAND')) gated.push({ family: '抓包读取与总览', need: 'REA_TSHARK_COMMAND + REA_CAPINFOS_COMMAND（且需 Wireshark 4.x）' });
  if (!has('REA_SIGROK_COMMAND')) gated.push({ family: '信号录音解码', need: 'REA_SIGROK_COMMAND（sigrok-cli 0.7.2）' });
  if (!has('REA_WABT_BIN_DIRECTORY')) gated.push({ family: 'WASM 校验与 WAT', need: 'REA_WABT_BIN_DIRECTORY（WABT 1.0.42）' });
  return {
    engineFreeReady: ENGINE_FREE_FAMILIES,
    gated,
    missingRequired: missingRequired.map((e) => e.name),
    brokenPaths: broken.map((e) => ({ name: e.name, value: e.value })),
  };
}
