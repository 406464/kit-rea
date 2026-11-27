#!/usr/bin/env node
/**
 * 撤掉本套件写进宿主的 REA 注册。
 *
 * own 宿主：
 *   - DSH：有原始快照就整份还原 cordis.patch.yml，否则只摘带标记的那一段
 *   - TRAE：有原始快照就整份还原 User/mcp.json，否则只摘掉 rea 这个键
 * upstream / manual 宿主：不代改别人的配置，只给撤销路径
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getHost, HOSTS, findHostsPresent } from '../lib/hosts.mjs';
import { uninstallDshEntry, readDshEntry, dshHome } from '../lib/dsh.mjs';
import { uninstallTraeEntry, readTraeRegistration, traeLayout } from '../lib/trae.mjs';
import { parseArgs, log, head, ok, bad, info, warn, confirm, relHome } from '../lib/cli.mjs';

function cleanState(dir, stateFile) {
  try {
    fs.rmSync(stateFile, { force: true });
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

function detectInstalledHome(args) {
  const home = args.home ? path.resolve(String(args.home)) : os.homedir();
  const hits = [];
  try {
    if (readDshEntry({ home }).exists) hits.push('dsh');
  } catch {
    /* ignore */
  }
  try {
    if (readTraeRegistration(traeLayout()).exists && readTraeRegistration(traeLayout()).ours) hits.push('trae');
  } catch {
    /* ignore */
  }
  return { home, hits };
}

async function main() {
  const args = parseArgs();
  const dryRun = Boolean(args['dry-run']);
  const assumeYes = Boolean(args.yes);
  const { home, hits } = detectInstalledHome(args);

  head('REA 套件 · 卸载');

  let hostId = args.host;
  if (!hostId) {
    if (hits.length === 1) hostId = hits[0];
    else {
      bad(`没有可唯一确定的、由本套件写入的注册（探测到：${hits.join(' , ') || '无'}）。请显式指定 --host <id>`);
      log(`可选：${HOSTS.map((h) => h.id).join(' , ')}`);
      return 1;
    }
  }

  const host = getHost(String(hostId));
  if (!host) {
    bad(`未知宿主：${hostId}`);
    return 1;
  }

  if (host.id === 'trae') {
    const lay = args['trae-user'] ? traeLayout({ traeUser: String(args['trae-user']) }) : traeLayout();
    const st = readTraeRegistration(lay);
    if (!st.exists) {
      info(`${relHome(lay.configFile)} 里没有名为 rea 的服务，无需处理`);
      if (!dryRun) cleanState(lay.stateDir, lay.stateFile);
      return 0;
    }
    head('将执行');
    info(`文件：${relHome(lay.configFile)}`);
    info(`归属：${st.ours ? '本套件所写（可回滚）' : '非本套件所写 —— 拒绝删除'}`);
    info('动作：还原原始文件或摘掉 rea 键；其它服务原样保留');
    if (dryRun) {
      log('演练（--dry-run，未写盘）。');
      log('');
      return 0;
    }
    if (!st.ours) {
      bad('该服务不是本套件写的，未做任何改动。要撤它请在宿主的 MCP 管理里删，或让上游 setup 处理。');
      return 1;
    }
    const proceed = await confirm('  继续回滚？', { assumeYes });
    if (!proceed) {
      log('已取消，未做任何改动。');
      log('');
      return 1;
    }
    const r = uninstallTraeEntry({ lay });
    if (r.action === 'failed' || r.action === 'refused') {
      bad(`${r.action}：${r.warnings.join('；')}`);
      return 1;
    }
    ok(`${relHome(r.file)}：${r.action === 'restored-original' ? '已还原原始文件' : r.action === 'removed-key' ? '已摘掉 rea 键' : r.action}`);
    for (const w of r.warnings) warn(w);
    log('完全重启 TRAE 后生效。');
    log('');
    return 0;
  }

  if (host.method !== 'own') {
    head('该宿主的注册不是本套件写的');
    info(host.note);
    log('撤销方式（任选其一）：');
    log('  - 在该宿主的 MCP 配置里删掉服务名 rea 的那一条');
    log(`  - 或用上游自带入口先看清注册落在哪个文件，再手工删：npx -y rea-agents doctor --client ${host.client ?? '<id>'} --json`);
    log('本套件不去改别人宿主里由上游写入的配置——那不是我们写的字节。');
    log('');
    return 0;
  }

  const dh = dshHome(home);
  const entry = readDshEntry({ home });
  if (!entry.exists) {
    info(`${relHome(dh.configFile)} 里没有本套件写的注册，无需处理`);
    if (!dryRun) cleanState(dh.stateDir, dh.stateFile);
    return 0;
  }

  head('将执行');
  info(`文件：${relHome(dh.configFile)}`);
  info('动作：只摘掉带 `# rea-kit:` 标记的那一段；其它 MCP 条目原样保留');
  if (entry.backups.length) info(`已有备份 ${entry.backups.length} 个；状态可用时优先还原原始文件`);
  if (dryRun) {
    log('演练（--dry-run，未写盘）。');
    log('');
    return 0;
  }

  const proceed = await confirm('  继续回滚？', { assumeYes });
  if (!proceed) {
    log('已取消，未做任何改动。');
    log('');
    return 1;
  }

  const r = uninstallDshEntry({ home });
  if (r.action === 'failed') {
    bad(r.warnings.join('；'));
    return 1;
  }
  ok(`${relHome(r.file)}：${r.action === 'restored-original' ? '已还原原始文件' : r.action === 'removed-block' ? '已摘掉本套件那段' : r.action}`);
  for (const w of r.warnings) warn(w);
  log('重启 DSH 后生效。');
  log('');
  return 0;
}

process.exit(await main());
