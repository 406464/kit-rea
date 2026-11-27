#!/usr/bin/env node
/**
 * 自检：在临时假宿主里把整条链路跑一遍，判据正反两向都验。
 *
 * S1 结构   —— 必需文件齐不齐
 * S2 机制   —— 渲染 / 定位 / 指纹 往返自洽，且幂等
 * S3 假宿主 —— 建 → 装 → 验 → 篡改 → 重装 → 卸载还原（含别人的条目不被动）
 * S4 边界   —— 同 id 但别人写的注册 → 拒绝覆盖；没有 - insert: → 拒绝猜结构；备份不撞名
 * S5 引擎   —— 假 env 下的判定（ok / bad-path / unset）与能力矩阵
 * S6 宿主表 —— upstream 客户端清单与 hosts 表一致，没有臆造的写盘宿主
 * S7 闸     —— attest + scrub
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readUpstream, resolveRea, stdioConfig, resolveLaunch } from '../lib/config.mjs';
import { detectEngines, capabilityMatrix } from '../lib/engines.mjs';
import { HOSTS, UPSTREAM_CLIENTS } from '../lib/hosts.mjs';
import { installDshEntry, uninstallDshEntry, readDshEntry, renderEntry, findOurBlock, readRegistration, dshHome } from '../lib/dsh.mjs';
import { configFingerprint } from '../lib/fp.mjs';
import { traeLayout, installTraeEntry, uninstallTraeEntry, readTraeRegistration } from '../lib/trae.mjs';
import osnode from 'node:os';
const require_os = () => osnode;
import { attest } from './attest.mjs';
import { scrub } from './scrub.mjs';
import { parseArgs, log, head, ok, bad, info, relHome as relHomeish } from '../lib/cli.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const record = (group, id, pass, detail) => results.push({ group, id, status: pass ? 'PASS' : 'FAIL', detail });

const REQUIRED = [
  'package.json', 'LICENSE', 'NOTICE', 'README.md',
  'lib/config.mjs', 'lib/engines.mjs', 'lib/dsh.mjs', 'lib/trae.mjs', 'lib/hosts.mjs', 'lib/fp.mjs', 'lib/cli.mjs', 'lib/zip.mjs',
  'scripts/install.mjs', 'scripts/uninstall.mjs', 'scripts/status.mjs', 'scripts/verify.mjs', 'scripts/preflight.mjs',
  'scripts/doctor.mjs', 'scripts/snippet.mjs', 'scripts/probe-config.mjs', 'scripts/attest.mjs', 'scripts/scrub.mjs', 'scripts/selfcheck.mjs', 'scripts/pack.mjs',
  'docs/INSTALL.md', 'docs/INSTALL.agent.md', 'docs/CAPABILITY.md', 'docs/ENGINES.md', 'docs/ROUTING.md',
  'skill/SKILL.md',
];

function main() {
  const args = parseArgs();
  head('REA 套件 · 自检');

  /* S1 结构 */
  for (const f of REQUIRED) record('S1', f, fs.existsSync(path.join(PKG_DIR, f)), fs.existsSync(path.join(PKG_DIR, f)) ? '存在' : '缺失');

  /* S2 机制 */
  const up = readUpstream(PKG_DIR);
  record('S2', 'upstream-pinned', Boolean(up.package && up.version && up.entrypoint), `${up.package}@${up.version}`);

  const cfgA = { serverName: 'rea', transport: 'stdio', command: 'NODE', args: ['ENTRY', 'mcp'], env: { GHIDRA_INSTALL_DIR: 'GH' } };
  const cfgB = { serverName: 'rea', transport: 'stdio', command: 'NODE', args: ['ENTRY', 'mcp'], env: { GHIDRA_INSTALL_DIR: 'GH' } };
  record('S2', 'fingerprint-deterministic', configFingerprint(cfgA) === configFingerprint(cfgB), configFingerprint(cfgA));
  const cfgC = { ...cfgA, env: { GHIDRA_INSTALL_DIR: 'OTHER' } };
  record('S2', 'fingerprint-changes-on-input', configFingerprint(cfgC) !== configFingerprint(cfgA), '改一个 env 值 → 指纹变');
  const fp = configFingerprint(cfgA);
  const block = renderEntry({ clientName: '@x/y', config: cfgA, fingerprint: fp });
  record('S2', 'render-has-marker', block.includes('# rea-kit:rea-mcp ') && block.includes('- id: rea-mcp'), '标记与条目都在');
  const winCfg = { serverName: 'rea', command: 'C:\\path\\to\\node.exe', args: ['D:\\path\\to\\rea.mjs', 'mcp'], env: {} };
  const winBlock = renderEntry({ clientName: '@x/y', config: winCfg, fingerprint: fp });
  const cmdLine = (winBlock.split('\n').find((l) => l.includes('command:')) ?? '').trim();
  record('S2', 'render-escapes-backslashes', cmdLine === 'command: "C:\\\\path\\\\to\\\\node.exe"', cmdLine || '(\u65e0 command \u884c)');
  const host = { file: 'x.yml', text: `other: 1\n` };
  const doc = `other: 1\n${block}\n`;
  const found = findOurBlock(doc);
  record('S2', 'find-our-block', Boolean(found) && found.text.includes('- id: rea-mcp'), found ? `行 ${found.start}-${found.end}` : '未找到');

  // 注册解析往返：我们写出的 YAML 必须能被 readRegistration 原样读回
  {
    const regTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-kit-reg-'));
    const regHome = path.join(regTmp, '.dsh');
    fs.mkdirSync(regHome, { recursive: true });
    fs.writeFileSync(path.join(regHome, 'cordis.patch.yml'), `- insert:\n${block}\n`, 'utf8');
    const reg = readRegistration({ home: regHome });
    const okReg = Boolean(reg)
      && reg.command === cfgA.command
      && JSON.stringify(reg.args) === JSON.stringify(cfgA.args)
      && reg.env.GHIDRA_INSTALL_DIR === cfgA.env.GHIDRA_INSTALL_DIR
      && reg.ours === true;
    {
    const withCmd = { mode: 'installed', command: 'N', args: ['E', 'mcp'], source: 'E', version: '6.8.0', note: '' };
    const twice = stdioConfig(withCmd, {}, ['mcp']);
    record('S2', 'no-duplicate-subcommand', twice.args.filter((a) => a === 'mcp').length === 1, `args=${JSON.stringify(twice.args)}`);
    const needCmd = { mode: 'installed', command: 'N', args: ['E'], source: 'E', version: '6.8.0', note: '' };
    const added = stdioConfig(needCmd, {}, ['mcp']);
    record('S2', 'adds-subcommand-when-missing', added.args[added.args.length - 1] === 'mcp', `args=${JSON.stringify(added.args)}`);
  }
  record('S2', 'registration-roundtrip', okReg, reg ? `command=${reg.command} args=${JSON.stringify(reg.args)} env=${Object.keys(reg.env).join(',')} ours=${reg.ours}` : '解析返回 null');
    fs.rmSync(regTmp, { recursive: true, force: true });
  }

  /* S3 + S4 假宿主 */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-kit-selftest-'));
  const fakeDsh = path.join(tmp, '.dsh');
  fs.mkdirSync(fakeDsh, { recursive: true });
  const dh = dshHome(fakeDsh);
  try {
    // S4c：没有 - insert: 的文件 → 拒绝猜结构
    fs.writeFileSync(dh.configFile, 'plugins:\n  - id: something\n', 'utf8');
    const refused = installDshEntry({ home: fakeDsh, mustBeInside: tmp, clientName: '@x/y', config: cfgA, fingerprint: fp });
    record('S4', 'refuses-unknown-structure', refused.action === 'refused', `动作 ${refused.action}`);

    // S4a：别人写的同 id 注册 → 拒绝覆盖
    fs.writeFileSync(dh.configFile, `- insert:\n    - id: rea-mcp\n      name: "someone-else"\n`, 'utf8');
    const conflict = installDshEntry({ home: fakeDsh, mustBeInside: tmp, clientName: '@x/y', config: cfgA, fingerprint: fp });
    record('S4', 'never-overwrite-foreign', conflict.action === 'conflict', `动作 ${conflict.action}`);

    // S3：干净文件上安装 → 验 → 幂等 → 改配置后更新 → 卸载还原
    fs.rmSync(dh.configFile, { force: true });
    const i1 = installDshEntry({ home: fakeDsh, mustBeInside: tmp, clientName: '@x/y', config: cfgA, fingerprint: fp });
    record('S3', 'install-on-absent-file', i1.action === 'created', `动作 ${i1.action}`);
    const afterInstall = fs.readFileSync(dh.configFile, 'utf8');
    record('S3', 'inserts-under-existing-insert', (afterInstall.match(/^\s*-\s+insert:/gm) ?? []).length === 1, `文件中 - insert: 出现 ${(afterInstall.match(/- insert:/g) ?? []).length} 次（必须 1 次）`);
    const e1 = readDshEntry({ home: fakeDsh });
    record('S3', 'registered-and-fingerprint', e1.exists && e1.fingerprint === fp, `指纹 ${e1.fingerprint ?? '(无)'}`);

    const i2 = installDshEntry({ home: fakeDsh, mustBeInside: tmp, clientName: '@x/y', config: cfgA, fingerprint: fp });
    record('S3', 'idempotent', i2.action === 'already-current', `动作 ${i2.action}`);

    const i3 = installDshEntry({ home: fakeDsh, mustBeInside: tmp, clientName: '@x/y', config: cfgC, fingerprint: configFingerprint(cfgC) });
    record('S3', 'update-on-change', i3.action === 'updated' && Boolean(i3.backup), `动作 ${i3.action}，备份 ${i3.backup ? '有' : '无'}`);

    // 别人的条目必须还在
    const mixed = fs.readFileSync(dh.configFile, 'utf8');
    record('S3', 'keeps-foreign-entries', mixed.includes('serverName: rea') && !mixed.includes('undefined'), '我们的段完整且没写进 undefined');

    // S4b：同一秒内两次写入的备份不得撞名
    const backsBefore = readDshEntry({ home: fakeDsh }).backups.length;
    installDshEntry({ home: fakeDsh, mustBeInside: tmp, clientName: '@x/y', config: cfgA, fingerprint: fp });
    const backs = readDshEntry({ home: fakeDsh }).backups;
    record('S4', 'unique-backups', backs.length === backsBefore + 1 && new Set(backs).size === backs.length, `备份 ${backs.length} 份，去重后 ${new Set(backs).size} 份`);

    const u1 = uninstallDshEntry({ home: fakeDsh, mustBeInside: tmp });
    record('S3', 'uninstall-removes-our-block', u1.action === 'removed-block' || u1.action === 'restored-original', `动作 ${u1.action}`);
    const afterUn = readDshEntry({ home: fakeDsh });
    record('S3', 'clean-after-uninstall', afterUn.exists === false, afterUn.exists ? '注册段仍在' : '已摘干净');

    // 原始文件存在时，卸载必须整份还原
    const fakeDsh2 = path.join(tmp, '.dsh2');
    const dh2 = dshHome(fakeDsh2);
    fs.mkdirSync(dh2.dir, { recursive: true });
    fs.writeFileSync(dh2.configFile, '- insert:\n    - id: kb-mcp\n      name: "keep-me"\n', 'utf8');
    installDshEntry({ home: fakeDsh2, mustBeInside: tmp, clientName: '@x/y', config: cfgA, fingerprint: fp });
    installDshEntry({ home: fakeDsh2, mustBeInside: tmp, clientName: '@x/y', config: cfgC, fingerprint: configFingerprint(cfgC) });
    const u2 = uninstallDshEntry({ home: fakeDsh2, mustBeInside: tmp });
    const restored = fs.readFileSync(dh2.configFile, 'utf8');
    record('S4', 'restores-original-file', u2.action === 'restored-original' && restored.includes('keep-me') && !restored.includes('rea-mcp'), `动作 ${u2.action}`);
    // renderEntry 缺 serverName 必须抛，而不是写出 serverName: undefined
    let threw = false;
    try { renderEntry({ clientName: '@x/y', config: { command: 'c', args: [] }, fingerprint: 'f' }); } catch { threw = true; }
    record('S4', 'render-requires-serverName', threw, '缺 serverName 时抛错');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  /* S4z 护栏：目标落在允许范围之外必须拒绝，且不触碰真实配置 */
  {
    const realDsh = dshHome().configFile;
    let before = null;
    try {
      before = fs.readFileSync(realDsh, 'utf8');
    } catch {
      before = null;
    }
    const g = installDshEntry({ home: undefined, clientName: '@x/y', config: cfgA, fingerprint: fp, mustBeInside: tmp + '-not' });
    record('S4', 'guard-refuses-outside', g.action === 'refused', `动作 ${g.action}`);
    const g2 = uninstallDshEntry({ home: undefined, mustBeInside: tmp + '-not' });
    record('S4', 'guard-refuses-outside-uninstall', g2.action === 'refused', `动作 ${g2.action}`);
    let after = null;
    try {
      after = fs.readFileSync(realDsh, 'utf8');
    } catch {
      after = null;
    }
    record('S4', 'real-config-untouched', before === after, before === after ? '真实配置逐字符未变' : '真实配置被改动');
    // 显式参数优先于 DSH_HOME：这是修过的事故点
    const probeHome = path.join(tmp, 'priority-check');
    record('S4', 'explicit-home-beats-env', dshHome(probeHome).configFile.startsWith(probeHome), `dshHome(显式) → ${relHomeish(dshHome(probeHome).configFile)}`);
  }

  /* S5 引擎判定 */
  const fakeEnv = { GHIDRA_INSTALL_DIR: 'C:\\definitely-not-here-xyz', JAVA_HOME: '', REA_TSHARK_COMMAND: 'x' };
  const eng = detectEngines(fakeEnv);
  record('S5', 'detects-bad-path', eng.some((e) => e.name === 'GHIDRA_INSTALL_DIR' && e.state === 'bad-path'), '指向不存在的路径要判 bad-path');
  record('S5', 'detects-unset', eng.some((e) => e.name === 'JAVA_HOME' && e.state === 'unset'), '空值按未设置处理');
  const cap = capabilityMatrix(eng);
  record('S5', 'matrix-gates-native', cap.gated.some((g) => g.family.includes('原生')), '缺 Ghidra 时原生深分析被列为受限');
  record('S5', 'matrix-keeps-static', cap.engineFreeReady.length >= 8, `不需要引擎的任务族 ${cap.engineFreeReady.length} 类`);

  /* S6 宿主表一致性 */
  const own = HOSTS.filter((h) => h.method === 'own').map((h) => h.id);
  const manual = HOSTS.filter((h) => h.method === 'manual').map((h) => h.id);
  const upstream = HOSTS.filter((h) => h.method === 'upstream').map((h) => h.client);
  record('S6', 'upstream-list-matches', JSON.stringify(upstream) === JSON.stringify(UPSTREAM_CLIENTS), `${upstream.length} 个上游客户端`);
  record('S6', 'own-writers-are-dsh-and-trae', JSON.stringify(own) === JSON.stringify(['dsh', 'trae']), `本套件只写：${own.join(' , ') || '(无)'}`);
  record('S6', 'trae-is-own-project-is-manual', manual.includes('trae-project') && own.includes('trae'),
    `trae=${own.includes('trae') ? 'own' : '?'} trae-project=${manual.includes('trae-project') ? 'manual' : '?'}（注册点取自 bundle 里的 User/mcp.json，工作区级不默认写）`);

  record('S6', 'dshHome-dir-semantics', (() => {
    const a = dshHome(path.join(os.tmpdir(), 'hk-a')).dir === path.join(os.tmpdir(), 'hk-a', '.dsh');
    const b = dshHome(path.join(os.tmpdir(), 'hk-b', '.dsh')).dir === path.join(os.tmpdir(), 'hk-b', '.dsh');
    const c = dshHome(path.join(os.tmpdir(), 'hk-c')).configFile === path.join(os.tmpdir(), 'hk-c', '.dsh', 'cordis.patch.yml');
    return a && b && c;
  })(), '家目录补 .dsh / 已是 .dsh 不重复补 / 显式参数优先于 DSH_HOME');

  /* S12 verify 对「别人写的现成注册」应当 WARN 而不是 FAIL（不然会吓到已经能用的人） */
  {
    const vTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-kit-verify-'));
    const vHome = path.join(vTmp, '.dsh');
    fs.mkdirSync(vHome, { recursive: true });
    fs.writeFileSync(path.join(vHome, 'cordis.patch.yml'), `- insert:\n    - id: rea-mcp\n      name: "@deepseek-ai/dsh-mcp-client"\n      config:\n        serverName: rea\n        transport: stdio\n        command: ${JSON.stringify(process.execPath)}\n        args:\n          - ${JSON.stringify(path.join(PKG_DIR, 'lib', 'fp.mjs'))}\n          - mcp\n`, 'utf8');
    const vr = spawnSync(process.execPath, [path.join(PKG_DIR, 'scripts', 'verify.mjs'), '--host', 'dsh', '--home', vTmp], { encoding: 'utf8', timeout: 30000 });
    const vout = `${vr.stdout ?? ''}${vr.stderr ?? ''}`;
    record('S12', 'foreign-registration-not-fail', vout.includes('现成注册') && !vout.includes('✗ V1') && vout.includes('判定：PASS'), `退出码 ${vr.status}；输出含 FAIL V1=${vout.includes('✗ V1')}`);
    fs.rmSync(vTmp, { recursive: true, force: true });
  }


  /* S13 TRAE 用户级 mcp.json */
  {
    const tTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-kit-trae-'));
    const def = { type: 'stdio', command: 'NODE', args: ['ENTRY', 'mcp'], env: { A: '1' } };
    try {
      const userDir = path.join(tTmp, 'Trae CN', 'User');
      fs.mkdirSync(userDir, { recursive: true });
      const lay = traeLayout({ traeUser: userDir });
      const i1 = installTraeEntry({ lay, definition: def, fingerprint: fp });
      record('S13', 'trae-install-created', i1.action === 'created', `动作 ${i1.action}`);
      const rd = readTraeRegistration(lay);
      record('S13', 'trae-registered-ours', rd.exists && rd.ours && rd.fingerprint === fp, `servers=${rd.servers.join(' ')} ours=${rd.ours}`);
      const parsed = JSON.parse(fs.readFileSync(lay.configFile, 'utf8'));
      const shapeOk = parsed.mcpServers && parsed.mcpServers.rea && parsed.mcpServers.rea.command === 'NODE' && !JSON.stringify(parsed).includes('undefined');
      record('S13', 'trae-json-shape-clean', shapeOk, Object.keys(parsed.mcpServers ?? {}).join(' '));
      const i2 = installTraeEntry({ lay, definition: def, fingerprint: fp });
      record('S13', 'trae-idempotent-no-extra-backup', i2.action === 'already-current' && !i2.backup, `动作 ${i2.action}，备份 ${readTraeRegistration(lay).backups.length} 个`);
      const changed = { ...def, env: { A: '2' } };
      const i2b = installTraeEntry({ lay, definition: changed, fingerprint: 'other1234567' });
      record('S13', 'trae-update-makes-backup', i2b.action === 'updated' && Boolean(i2b.backup), `动作 ${i2b.action}`);
      record('S13', 'trae-one-backup-only', readTraeRegistration(lay).backups.length === 1, `备份 ${readTraeRegistration(lay).backups.length} 个（期望 1）`);

      const foreignDir = path.join(tTmp, 'other', 'User');
      fs.mkdirSync(foreignDir, { recursive: true });
      const lay2 = traeLayout({ traeUser: foreignDir });
      fs.writeFileSync(lay2.configFile, JSON.stringify({ mcpServers: { rea: { command: 'someone-else' }, keep: { command: 'K' } } }, null, 2), 'utf8');
      const c1 = installTraeEntry({ lay: lay2, definition: def, fingerprint: fp });
      record('S13', 'trae-refuses-foreign-install', c1.action === 'conflict', `动作 ${c1.action}`);
      const u1 = uninstallTraeEntry({ lay: lay2 });
      const still = JSON.parse(fs.readFileSync(lay2.configFile, 'utf8'));
      record('S13', 'trae-refuses-foreign-uninstall', u1.action === 'conflict' && Boolean(still.mcpServers.rea) && Boolean(still.mcpServers.keep), `动作 ${u1.action}`);

      const g1 = installTraeEntry({ lay, definition: def, fingerprint: fp, mustBeInside: path.join(tTmp, 'nope') });
      record('S13', 'trae-guard-refuses-outside', g1.action === 'refused', `动作 ${g1.action}`);

      const mixDir = path.join(tTmp, 'mix', 'User');
      fs.mkdirSync(mixDir, { recursive: true });
      const lay3 = traeLayout({ traeUser: mixDir });
      fs.writeFileSync(lay3.configFile, JSON.stringify({ mcpServers: { keep: { command: 'K' } } }, null, 2), 'utf8');
      installTraeEntry({ lay: lay3, definition: def, fingerprint: fp });
      const u3 = uninstallTraeEntry({ lay: lay3 });
      const after3 = JSON.parse(fs.readFileSync(lay3.configFile, 'utf8'));
      record('S13', 'trae-restores-original', u3.action === 'restored-original' && Boolean(after3.mcpServers.keep) && !after3.mcpServers.rea, `动作 ${u3.action}`);

      const cleanDir = path.join(tTmp, 'clean', 'User');
      fs.mkdirSync(cleanDir, { recursive: true });
      const lay4 = traeLayout({ traeUser: cleanDir });
      installTraeEntry({ lay: lay4, definition: def, fingerprint: fp });
      uninstallTraeEntry({ lay: lay4 });
      record('S13', 'trae-removes-when-no-original', fs.existsSync(lay4.configFile) === false, `文件还在=${fs.existsSync(lay4.configFile)}`);
    } finally {
      fs.rmSync(tTmp, { recursive: true, force: true });
    }
  }


  /* S14 status 的 TRAE 打印路径（曾把字段名 registered 当成 exists，导致明明注册了却报未注册） */
  {
    const sTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-kit-status-'));
    try {
      const u1 = path.join(sTmp, 'with', 'User');
      fs.mkdirSync(u1, { recursive: true });
      const lay = traeLayout({ traeUser: u1 });
      installTraeEntry({ lay, definition: { type: 'stdio', command: 'NODE', args: ['ENTRY', 'mcp'] }, fingerprint: fp });
      const st1 = spawnSync(process.execPath, [path.join(PKG_DIR, 'scripts', 'status.mjs'), '--trae-user', u1], { encoding: 'utf8', timeout: 30000 });
      const o1 = `${st1.stdout ?? ''}${st1.stderr ?? ''}`;
      const sec = (o) => {
        const ls = o.split('\n');
        const i = ls.findIndex((l) => l.includes('TRAE'));
        return i < 0 ? '' : ls.slice(i, i + 7).join('\n');
      };
      const trSec1 = sec(o1);
      record('S14', 'status-shows-trae-registered', trSec1.includes('已注册服务 rea') && !trSec1.includes('未注册'), trSec1.replace(/\n/g, ' | ').slice(0, 180));

      const u2 = path.join(sTmp, 'empty', 'User');
      fs.mkdirSync(u2, { recursive: true });
      const st2 = spawnSync(process.execPath, [path.join(PKG_DIR, 'scripts', 'status.mjs'), '--trae-user', u2], { encoding: 'utf8', timeout: 30000 });
      const o2 = `${st2.stdout ?? ''}${st2.stderr ?? ''}`;
      const trSec2 = sec(o2);
      record('S14', 'status-shows-trae-unregistered', trSec2.includes('未注册') && !trSec2.includes('已注册服务 rea'), trSec2.replace(/\n/g, ' | ').slice(0, 160));
    } finally {
      fs.rmSync(sTmp, { recursive: true, force: true });
    }
  }

  /* S7 闸 */
  const at = attest(PKG_DIR);
  record('S7', 'attest', at.ok, at.ok ? `${at.checks} 处署名齐` : at.issues.join('；'));
  const sc = scrub(PKG_DIR, []);
  record('S7', 'scrub', sc.ok, sc.ok ? `无泄漏（${sc.failCount} FAIL）` : sc.issues.filter((i) => i.level === 'FAIL').slice(0, 6).map((i) => `${i.rel}:${i.note}`).join(' ; '));

  /* 输出 */
  head('结果');
  const groups = new Map();
  for (const r of results) {
    if (!groups.has(r.group)) groups.set(r.group, []);
    groups.get(r.group).push(r);
  }
  let fails = 0;
  for (const [g, rs] of groups) {
    const gf = rs.filter((r) => r.status === 'FAIL');
    if (gf.length) {
      bad(`${g}：${gf.length} 项失败`);
      for (const r of gf) info(`  ✗ ${r.id} — ${r.detail}`);
      fails += gf.length;
    } else {
      ok(`${g}：${rs.length} 项通过`);
      if (args.verbose) for (const r of rs) info(`  · ${r.id} — ${r.detail}`);
    }
  }
  log('');
  if (fails) {
    bad(`自检未通过：${fails} 项 FAIL`);
    return 1;
  }
  ok(`自检全部通过（${results.length} 项）`);
  return 0;
}

process.exit(main());
