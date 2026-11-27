#!/usr/bin/env node
/**
 * 状态总览：宿主、启动方式、注册状态、引擎、现在能跑哪类任务。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readUpstream, resolveLaunch, serverScopedConfig } from '../lib/config.mjs';
import { ENGINE_ENV, detectEngines, capabilityMatrix, ENGINE_FREE_FAMILIES } from '../lib/engines.mjs';
import { HOSTS, findHostsPresent } from '../lib/hosts.mjs';
import { readDshEntry, dshHome } from '../lib/dsh.mjs';
import { readTraeRegistration, traeLayout } from '../lib/trae.mjs';
import { configFingerprint } from '../lib/fp.mjs';
import { parseArgs, log, head, ok, bad, info, warn, relHome } from '../lib/cli.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function main() {
  const args = parseArgs();
  const json = Boolean(args.json);
  const home = args.home ? path.resolve(String(args.home)) : os.homedir();

  const up = readUpstream(PKG_DIR);
  const launch = resolveLaunch({
    pkgDir: PKG_DIR,
    reaDir: args['rea-dir'] ? String(args['rea-dir']) : undefined,
    entry: args['rea-entry'] ? String(args['rea-entry']) : undefined,
    engineNames: ENGINE_ENV.map((e) => e.name),
  });
  const resolved = launch.resolved;
  const env = launch.env;
  const cfg = serverScopedConfig(resolved, env);
  const fp = configFingerprint(cfg);
  const engines = detectEngines(launch.env);
  const cap = capabilityMatrix(engines);
  const dshEntry = readDshEntry({ home });

  const report = {
    upstream: { package: up.package, pinnedVersion: up.version, repo: up.repo },
    launch: { mode: resolved.mode, source: resolved.source, note: resolved.note },
    fingerprint: fp,
    hosts: { present: findHostsPresent(), supported: HOSTS.map((h) => h.id) },
    trae: (() => {
      const tl = traeLayout({ traeUser: args['trae-user'] ? String(args['trae-user']) : undefined });
      const t = readTraeRegistration(tl);
      return { file: t.file, registered: t.exists, ours: t.ours, oursField: t.ours, fingerprint: t.fingerprint, servers: t.servers, discovered: tl.discovered, error: t.error ?? null };
    })(),
    dsh: { file: dshEntry.file, registered: dshEntry.exists, fingerprint: dshEntry.fingerprint, matches: dshEntry.fingerprint === fp, foreignSameId: Boolean(dshEntry.foreign), backups: dshEntry.backups },
    engines: engines.map((e) => ({ name: e.name, kind: e.kind, state: e.state, unlocks: e.unlocks })),
    capability: cap,
  };

  if (json) {
    log(JSON.stringify(report, null, 2));
    return 0;
  }

  head('REA 套件 · 状态');
  info(`上游：${up.package}@${up.version}`);
  info(`启动方式：${resolved.mode} → ${relHome(resolved.source)}`);
  const fromReg = Object.entries(launch.envFrom ?? {}).filter(([, v]) => v === 'registration').map(([k]) => k);
  if (fromReg.length) info(`  引擎变量取自宿主注册：${fromReg.join(' , ')}`);
  if (resolved.note) warn(`  ${resolved.note}`);
  info(`当前配置指纹：${fp}`);

  head('宿主');
  const present = findHostsPresent();
  info(`探测到：${present.join(' , ') || '（无）'}`);
  const dh = dshHome(home);
  if (dshEntry.exists) {
    ok(`DSH 已注册：${relHome(dh.configFile)}`);
    if (dshEntry.matches) ok(`  指纹一致：${dshEntry.fingerprint}`);
    else bad(`  指纹不一致：文件=${dshEntry.fingerprint ?? '(无)'} 期望=${fp}（配置或引擎环境变了，跑 install.mjs 更新）`);
    if (dshEntry.backups.length) info(`  备份 ${dshEntry.backups.length} 个`);
  } else {
    info(`DSH 未注册（目标：${relHome(dh.configFile)}）`);
  }
  if (dshEntry.foreign) warn('  文件里有一条同 id 但不是本套件写的注册：本套件不会覆盖它');

  head('TRAE');
  const tl = traeLayout({ traeUser: args['trae-user'] ? String(args['trae-user']) : undefined });
  const tr = readTraeRegistration(tl);
  if (tr.error) bad(`TRAE 的 mcp.json 解析失败：${tr.error}（本套件不会去猜它的内容）`);
  if (tr.exists) {
    ok(`已注册服务 rea：${relHome(tr.file)}${tr.ours ? '（本套件所写，可回滚）' : '（非本套件所写，本套件不会改它）'}`);
    info(`  全部服务：${tr.servers.join(' , ')}`);
    info(`  归属：${tr.ours ? '本套件所写（可回滚）' : '非本套件所写（本套件不会改它）'}`);
  } else {
    info(`未注册（目标：${relHome(tr.file)}${tl.discovered ? '' : '；该目录尚未存在'}）`);
    if (tr.servers.length) info(`  现有服务：${tr.servers.join(' , ')}`);
  }

  head('引擎（只探测，不下载）');
  for (const e of engines) {
    const mark = e.state === 'ok' ? '✓' : e.state === 'bad-path' ? '✗' : '·';
    const line = `${mark} ${e.name}［${e.kind}］${e.unlocks}`;
    if (e.state === 'ok') ok(line);
    else if (e.state === 'bad-path') bad(`${line}（路径不存在或不对：${relHome(String(e.value))}）`);
    else info(`${line}（未设置）`);
  }

  head('现在能跑什么');
  info(`不需要任何原生引擎的任务族：${ENGINE_FREE_FAMILIES.length} 类`);
  for (const f of ENGINE_FREE_FAMILIES) info(`  · ${f}`);
  if (cap.gated.length) {
    info('需要补引擎才能跑的：');
    for (const g of cap.gated) warn(`  · ${g.family} → 需要 ${g.need}`);
  }
  log('');
  return 0;
}

process.exit(main());
