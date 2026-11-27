#!/usr/bin/env node
/**
 * 断言式自检：注册到位了吗、指纹对不对、命令可解析吗、版本真的锁住了吗。
 *
 * 判据只说事实，不承诺效果：V1–V5 全绿只证明「配置与本机条件成立」，
 * 工具是否真的出现在会话里要由宿主确认（重启后看工具清单）。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readUpstream, resolveLaunch, serverScopedConfig } from '../lib/config.mjs';
import { ENGINE_ENV, detectEngines } from '../lib/engines.mjs';
import { getHost } from '../lib/hosts.mjs';
import { readDshEntry, dshHome } from '../lib/dsh.mjs';
import { readTraeRegistration, traeLayout } from '../lib/trae.mjs';
import { configFingerprint } from '../lib/fp.mjs';
import { parseArgs, log, head, ok, bad, info, warn, relHome } from '../lib/cli.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function localPackageVersion(entryPath) {
  // 从入口往上找最近的 package.json，读出版本，用来核对是否漂移
  let dir = path.dirname(entryPath);
  for (let i = 0; i < 6; i += 1) {
    const p = path.join(dir, 'package.json');
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (j.name) return { name: j.name, version: j.version ?? null, file: p };
    } catch {
      /* keep walking up */
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function main() {
  const args = parseArgs();
  const json = Boolean(args.json);
  const home = args.home ? path.resolve(String(args.home)) : os.homedir();
  const host = getHost(String(args.host ?? 'dsh'));

  const layers = [];
  const add = (id, status, title, detail) => layers.push({ id, status, title, detail });

  if (!host) {
    add('H0', 'FAIL', '宿主有效', `未知宿主：${args.host}`);
  } else if (host.method !== 'own') {
    add('H0', 'SKIP', '宿主写盘归属', `${host.label} 的注册不是本套件写的（方式 ${host.method}），结构断言不适用`);
  }

  const up = readUpstream(PKG_DIR);
  const launch = resolveLaunch({
    pkgDir: PKG_DIR,
    home,
    reaDir: args['rea-dir'] ? String(args['rea-dir']) : undefined,
    entry: args['rea-entry'] ? String(args['rea-entry']) : undefined,
    engineNames: ENGINE_ENV.map((e) => e.name),
  });
  const resolved = launch.resolved;
  const env = launch.env;
  const cfg = serverScopedConfig(resolved, env);
  const fp = configFingerprint(cfg);

  // T* 组：TRAE 用户级 mcp.json（--host trae 时才跑）
  if (host && host.id === 'trae') {
    const lay = args['trae-user'] ? traeLayout({ traeUser: String(args['trae-user']) }) : traeLayout();
    const t = readTraeRegistration(lay);
    if (t.error) add('T1', 'FAIL', 'TRAE mcp.json 可解析', t.error);
    else if (!t.exists) add('T1', 'FAIL', 'TRAE 已注册 rea', `${relHome(t.file)} 里没有 rea 服务（跑 node scripts/install.mjs --host trae）`);
    else if (!t.ours) add('T1', 'WARN', 'TRAE 已注册 rea', `${relHome(t.file)} 里有 rea，但不是本套件写的：本套件不会改它`);
    else if (t.fingerprint !== fp) add('T1', 'FAIL', 'TRAE 配置指纹一致', `文件=${t.fingerprint ?? '(无)'} 期望=${fp}（入口或引擎变了，重跑 install）`);
    else add('T1', 'PASS', 'TRAE 注册与指纹', `${relHome(t.file)} · 服务 ${t.servers.join(' ')} · 指纹 ${t.fingerprint}`);
    const def = t.exists ? (JSON.parse(fs.readFileSync(t.file, 'utf8')).mcpServers?.rea ?? {}) : {};
    const argsOk = Array.isArray(def.args) && def.args.length > 0 && fs.existsSync(def.args[0] ?? '');
    const cmdOk = Boolean(def.command) && fs.existsSync(def.command);
    if (t.exists) {
      if (cmdOk && argsOk) add('T2', 'PASS', 'TRAE 服务定义可解析', `${relHome(def.command)} + ${relHome(def.args[0])}`);
      else add('T2', 'FAIL', 'TRAE 服务定义可解析', `command 存在=${cmdOk}，入口存在=${argsOk}`);
      if (def.type === 'stdio') add('T3', 'PASS', 'TRAE 传输类型', 'stdio');
      else add('T3', 'WARN', 'TRAE 传输类型', `type=${def.type ?? '(缺)'}`);
    }
  }

  // V1 注册存在且带标记
  if (host && host.method === 'own') {
    const e = readDshEntry({ home });
    if (!e.exists) {
      if (e.foreign) add('V1', 'WARN', '注册已写入', `${relHome(e.file)} 里已有一条同 id 的现成注册（不是本套件写的）。它能用的话不必安装；要让本套件接管并纳管回滚，请先自行处理那条`);
      else add('V1', 'FAIL', '注册已写入', `${relHome(e.file)} 里没有带 # rea-kit: 标记的注册段`);
    }
    else if (e.foreign) add('V1', 'WARN', '注册已写入', '文件里另有一条同 id 但不是本套件写的注册（未覆盖，属正常提示）');
    else add('V1', 'PASS', '注册已写入', e.file);

    // V2 指纹一致
    if (!e.exists) add('V2', e.foreign ? 'WARN' : 'FAIL', '配置指纹一致', e.foreign ? '现成注册非本套件所写，不比对指纹（本套件不会改它）' : '无法比对：未注册');
    else if (e.fingerprint !== fp) add('V2', 'FAIL', '配置指纹一致', `文件=${e.fingerprint ?? '(无)'} 期望=${fp}（入口或引擎环境变了，跑 install.mjs 更新）`);
    else add('V2', 'PASS', '配置指纹一致', fp);
  }

  // V3 命令可解析
  if (resolved.mode === 'invalid') {
    add('V3', 'FAIL', '启动命令可解析', resolved.note);
  } else if (resolved.mode === 'npx') {
    const npmOk = (() => {
      try {
        fs.accessSync(path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'npm.cmd' : 'npm'), fs.constants.R_OK);
        return true;
      } catch {
        return false;
      }
    })();
    if (npmOk) add('V3', 'PASS', '启动命令可解析', `经 npx 获取（锁定 ${up.package}@${up.version}），npm 与 node 同目录可用`);
    else add('V3', 'WARN', '启动命令可解析', `node 找到了但同目录没有 npm：npx 模式可能起不来。建议先装好 REA 再用 --rea-dir 指过去`);
  } else {
    const cmdOk = fs.existsSync(resolved.command);
    const entryOk = fs.existsSync(resolved.source);
    if (cmdOk && entryOk) add('V3', 'PASS', '启动命令可解析', `${relHome(resolved.command)} + ${relHome(resolved.source)}`);
    else add('V3', 'FAIL', '启动命令可解析', `command 存在=${cmdOk}，入口存在=${entryOk}`);
  }

  // V4 版本锁定没有被漂移打破
  if (resolved.mode === 'installed' || resolved.mode === 'explicit' || resolved.mode === 'registered') {
    const v = localPackageVersion(resolved.source);
    if (!v) add('V4', 'WARN', '版本锁定一致', '找不到入口所属的 package.json，无法核对版本');
    else if (v.name !== up.package) add('V4', 'WARN', '版本锁定一致', `入口所属包是 ${v.name}，与预期 ${up.package} 不同`);
    else if (v.version !== up.version) add('V4', 'FAIL', '版本锁定一致', `本机装的是 ${v.name}@${v.version}，套件锁定的是 ${up.version}（文档与工具清单可能不匹配：改 _upstream.pinnedVersion 或换入口）`);
    else add('V4', 'PASS', '版本锁定一致', `${v.name}@${v.version}`);
  } else {
    add('V4', 'PASS', '版本锁定一致', `npx 模式按 ${up.package}@${up.version} 获取`);
  }

  // V5 引擎路径真实
  const engines = detectEngines(launch.env);
  const broken = engines.filter((e) => e.state === 'bad-path');
  if (broken.length) add('V5', 'FAIL', '引擎路径真实', broken.map((e) => `${e.name} → ${relHome(String(e.value))}`).join(' , '));
  else add('V5', 'PASS', '引擎路径真实', `已设的 ${engines.filter((e) => e.state === 'ok').length} 个都真实存在`);

  const unsetRequired = engines.filter((e) => e.kind === 'required' && e.state === 'unset').map((e) => e.name);
  if (unsetRequired.length) add('V6', 'INFO', '必需引擎覆盖度', `未设置：${unsetRequired.join(' , ')}（只影响需要它们的任务族，静态类任务不需要）`);
  else add('V6', 'PASS', '必需引擎覆盖度', '全部已设且真实');

  const summary = { pass: 0, fail: 0, warn: 0, info: 0, skip: 0 };
  for (const l of layers) {
    if (l.status === 'PASS') summary.pass += 1;
    else if (l.status === 'FAIL') summary.fail += 1;
    else if (l.status === 'WARN') summary.warn += 1;
    else if (l.status === 'SKIP') summary.skip += 1;
    else summary.info += 1;
  }
  const verdict = summary.fail === 0 ? 'PASS' : 'FAIL';

  if (json) {
    log(JSON.stringify({ verdict, summary, layers, fingerprint: fp, launch: resolved, upstream: up, home: os.homedir() ? undefined : undefined }, null, 2));
    return verdict === 'PASS' ? 0 : 1;
  }

  head('REA 套件 · 自检');
  info(`上游：${up.package}@${up.version}；启动方式 ${resolved.mode}；指纹 ${fp}`);
  for (const l of layers) {
    if (l.status === 'PASS') ok(`${l.id} ${l.title}：${l.detail}`);
    else if (l.status === 'FAIL') bad(`${l.id} ${l.title}：${l.detail}`);
    else if (l.status === 'SKIP') info(`${l.id} ${l.title}：${l.detail}（跳过）`);
    else warn(`${l.id} ${l.title}：${l.detail}`);
  }
  info(`判定：${verdict}（通过 ${summary.pass} / 失败 ${summary.fail} / 提示 ${summary.warn + summary.info} / 跳过 ${summary.skip}）`);
  log('');
  if (verdict === 'PASS') ok('配置侧全绿。工具是否出现在会话里，请重启宿主后在工具清单里确认——这一步本套件证明不了。');
  else warn('有 FAIL：按上面每条的 detail 处理，再跑一次。');
  log('');
  return verdict === 'PASS' ? 0 : 1;
}

process.exit(main());
