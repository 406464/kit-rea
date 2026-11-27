#!/usr/bin/env node
/**
 * 把 REA 注册进指定 agent 宿主。
 *
 * 三种走法：
 *   own      （DSH/Cordis、TRAE 用户级）本套件写配置：标记/指纹、备份、幂等、可回滚
 *   upstream （Claude Code / Codex / Cursor / VS Code …）调上游自带 setup，本套件只编排
 *   manual   （TRAE 工作区级、其它客户端）不写盘，输出可粘贴配置与界面步骤
 *
 * 默认先预览再确认；非交互环境必须显式 --yes。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readUpstream, resolveLaunch, serverScopedConfig } from '../lib/config.mjs';
import { ENGINE_ENV } from '../lib/engines.mjs';
import { getHost, HOSTS, findHostsPresent } from '../lib/hosts.mjs';
import { installDshEntry, readDshEntry, dshHome } from '../lib/dsh.mjs';
import { installTraeEntry, readTraeRegistration, traeLayout } from '../lib/trae.mjs';
import { configFingerprint } from '../lib/fp.mjs';
import { parseArgs, log, head, ok, bad, info, warn, confirm, relHome } from '../lib/cli.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function pickHost(args) {
  if (args.host) return getHost(String(args.host));
  const present = findHostsPresent();
  if (present.length === 1) return getHost(present[0]);
  return { ambiguous: present };
}

function runUpstreamSetup(client, doDryRun) {
  const up = readUpstream(PKG_DIR);
  const argv = ['-y', `${up.package}@${up.version}`, 'setup', '--client', client, doDryRun ? '--dry-run' : '--yes'];
  info(`调用上游：${up.package}@${up.version} setup --client ${client} ${doDryRun ? '--dry-run' : '--yes'}`);
  const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', argv, { encoding: 'utf8', timeout: 240000 });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) bad(`无法执行 npx：${r.error.message}`);
  return r.status ?? 1;
}

function reportNextTrae() {
  head('下一步');
  log('  1) 完全退出 TRAE（含后台进程）再重开——MCP 服务在启动时加载。');
  log('  2) 插件市场 → 管理 → MCP：确认 rea 在列、开关为开。');
  log('  3) 新对话里让它调一个不需要引擎的 REA 工具（例如对一个本地 exe 跑 inspect_pe_imports）。');
  log('  4) 退回：node scripts/uninstall.mjs --host trae');
  log('');
}

async function installTrae(args, cfg, fp) {
  const lay = args['trae-user'] ? traeLayout({ traeUser: String(args['trae-user']) }) : traeLayout();
  const def = { type: 'stdio', command: cfg.command, args: cfg.args, ...(cfg.env ? { env: cfg.env } : {}) };
  const before = readTraeRegistration(lay);

  head('目标');
  const tag = before.exists ? (before.ours ? '（已有 rea 服务，本套件所写，将更新）' : '（已有 rea 服务，但不是本套件写的）') : '（尚无该服务）';
  info(`配置文件：${relHome(lay.configFile)} ${tag}`);
  if (before.servers.length) info(`现有服务：${before.servers.join(' , ')}`);
  if (!lay.discovered) warn('  没探测到 TRAE 的 User 目录：将按默认路径创建；必要时用 --trae-user 指定');
  info(`服务定义：type=stdio command=${relHome(def.command)} args=${JSON.stringify(def.args.map((a) => relHome(String(a))))} env=${Object.keys(cfg.env ?? {}).length} 项`);

  if (args['dry-run']) {
    const r = installTraeEntry({ lay, definition: def, fingerprint: fp, dryRun: true });
    head('演练（--dry-run，未写盘）');
    info(`结果：${r.action}`);
    for (const w of r.warnings) warn(w);
    if (r.preview) {
      log('将要写入的内容预览：');
      log(String(r.preview).split('\n').map((l) => `  ${l}`).join('\n'));
    }
    log('去掉 --dry-run 即可实际安装。');
    log('');
    return 0;
  }

  const proceed = await confirm('  继续写入 TRAE 的用户级 MCP 配置？', { assumeYes: Boolean(args.yes) });
  if (!proceed) {
    log('已取消，未做任何改动。');
    log('');
    return 1;
  }

  const r = installTraeEntry({ lay, definition: def, fingerprint: fp });
  if (r.action === 'failed' || r.action === 'refused' || r.action === 'conflict') {
    bad(`${r.action}：${r.warnings.join('；')}`);
    return 1;
  }
  if (r.action === 'already-current') ok('已是最新，无需改动（没再写一遍，也没再堆备份）');
  else {
    ok(`已写入 ${relHome(r.file)}（${r.action}）`);
    if (r.backup) info(`  备份：${relHome(r.backup)}`);
  }
  for (const w of r.warnings) warn(w);
  reportNextTrae();
  return 0;
}

async function installDsh(args, home, cfg, fp) {
  const dh = dshHome(home);
  const before = readDshEntry({ home });

  head('目标');
  info(`配置文件：${relHome(dh.configFile)}${before.exists ? '（已有本套件的注册，将更新）' : ''}`);
  if (before.foreign) warn('  注意：文件里有一条同 id 但不是本套件写的注册——本次不会覆盖它');
  info(`写入内容：serverName=rea transport=stdio command=${relHome(cfg.command)} args=${JSON.stringify(cfg.args.map((a) => relHome(String(a))))} env=${Object.keys(cfg.env ?? {}).length} 项`);

  if (args['dry-run']) {
    const r = installDshEntry({ home, clientName: '@deepseek-ai/dsh-mcp-client', config: cfg, fingerprint: fp, dryRun: true });
    head('演练（--dry-run，未写盘）');
    info(`结果：${r.action}`);
    for (const w of r.warnings) warn(w);
    if (r.preview) log(String(r.preview).split('\n').map((l) => `  ${l}`).join('\n'));
    log('去掉 --dry-run 即可实际安装。');
    log('');
    return 0;
  }

  const proceed = await confirm('  继续写入该宿主的 MCP 配置？', { assumeYes: Boolean(args.yes) });
  if (!proceed) {
    log('已取消，未做任何改动。');
    log('');
    return 1;
  }

  const r = installDshEntry({ home, clientName: '@deepseek-ai/dsh-mcp-client', config: cfg, fingerprint: fp });
  if (r.action === 'failed' || r.action === 'refused' || r.action === 'conflict') {
    bad(`${r.action}：${r.warnings.join('；')}`);
    return 1;
  }
  if (r.action === 'already-current') ok('已是最新，无需改动');
  else ok(`已写入 ${relHome(r.file)}（${r.action}）`);
  if (r.backup) info(`  备份：${relHome(r.backup)}`);
  for (const w of r.warnings) warn(w);

  head('下一步');
  log('  1) 重启 DSH（或重连该 MCP），新会话里确认 REA 工具出现。');
  log('  2) 跑自检：node scripts/verify.mjs --host dsh');
  log('  3) 引擎没配全时，缺的只是需要它的任务族；静态类任务不需要原生引擎。');
  log('  4) 退回：node scripts/uninstall.mjs --host dsh');
  log('');
  return 0;
}

async function installUpstream(args, host) {
  head('预览上游的注册计划（只读）');
  const code = runUpstreamSetup(host.client, true);
  if (code !== 0) {
    bad(`上游 dry-run 失败（退出码 ${code}）。先看上面的报错，再决定是否继续。`);
    return 1;
  }
  if (args['dry-run']) {
    log('演练模式：没有执行 --yes，未改任何配置。');
    log('');
    return 0;
  }
  const proceed = await confirm('  按上面这份计划写入配置？（上游会同时替换它自带的技能文件）', { assumeYes: Boolean(args.yes) });
  if (!proceed) {
    log('已取消，未改任何配置。');
    log('');
    return 1;
  }
  head('执行上游 setup --yes');
  const c2 = runUpstreamSetup(host.client, false);
  if (c2 === 0) ok('上游注册完成。重启该宿主后确认 REA 工具出现在会话里。');
  else bad(`上游 setup 退出码 ${c2}`);
  return c2 === 0 ? 0 : 1;
}

async function main() {
  const args = parseArgs();
  const home = args.home ? path.resolve(String(args.home)) : os.homedir();

  head('REA 套件 · 安装');

  const picked = pickHost(args);
  if (!picked) {
    bad(`未知宿主：${args.host}`);
    log(`可选：${HOSTS.map((h) => h.id).join(' , ')}`);
    return 1;
  }
  if (picked.ambiguous) {
    bad(`探测到多个宿主（${picked.ambiguous.join(' , ') || '无'}），无法决定给谁装。请加 --host <id>。`);
    log(`可选：${HOSTS.map((h) => h.id).join(' , ')}`);
    return 1;
  }

  const host = picked;
  const up = readUpstream(PKG_DIR);
  info(`宿主：${host.label}（方式 ${host.method}）`);
  info(`上游锁定：${up.package}@${up.version}`);

  const launch = resolveLaunch({
    pkgDir: PKG_DIR,
    home,
    reaDir: args['rea-dir'] ? String(args['rea-dir']) : undefined,
    entry: args['rea-entry'] ? String(args['rea-entry']) : undefined,
    engineNames: ENGINE_ENV.map((e) => e.name),
  });
  const resolved = launch.resolved;
  if (resolved.mode === 'invalid') {
    bad(resolved.note);
    return 1;
  }
  info(`启动方式：${resolved.mode} → ${relHome(resolved.source)}`);
  if (resolved.mode === 'npx') warn('  本机没找到已装的 REA 入口：将按锁定版本经 npx 获取（首次会联网并写 npm 缓存）');
  if (resolved.mode === 'registered') info('  复用宿主现有注册指向的入口（那份注册不是本套件写的，不会被改动）');

  const cfg = serverScopedConfig(resolved, launch.env);
  const fp = configFingerprint(cfg);
  info(`配置指纹：${fp}`);

  if (host.method === 'manual') {
    head('该宿主由本套件不写盘');
    info(host.note);
    log('请在宿主界面里填这三项（服务名建议 rea）：');
    log(`  command = ${cfg.command}`);
    log(`  args    = ${JSON.stringify(cfg.args)}`);
    if (cfg.env) log(`  env     = ${JSON.stringify(cfg.env)}`);
    log('或跑 node scripts/snippet.mjs 拿完整 JSON/YAML 片段。');
    warn('这份输出含本机绝对路径：只用于贴进配置，不要转存或分享。');
    return 0;
  }

  if (host.method === 'upstream') return installUpstream(args, host);
  if (host.id === 'trae') return installTrae(args, cfg, fp);
  return installDsh(args, home, cfg, fp);
}

process.exit(await main());
