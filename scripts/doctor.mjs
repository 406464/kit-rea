#!/usr/bin/env node
/**
 * 跑上游自带的 `doctor`，把结果压成一屏可读的结论。
 *
 * 只读：doctor 不改配置。要改配置用 install.mjs（它会先给出上游的 dry-run 计划）。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readUpstream, resolveRea } from '../lib/config.mjs';
import { parseArgs, log, head, ok, bad, info, warn, relHome } from '../lib/cli.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function main() {
  const args = parseArgs();
  const client = args.client ? String(args.client) : null;
  const up = readUpstream(PKG_DIR);
  const resolved = resolveRea({
    pkgDir: PKG_DIR,
    reaDir: args['rea-dir'] ? String(args['rea-dir']) : undefined,
    entry: args['rea-entry'] ? String(args['rea-entry']) : undefined,
  });

  head('上游 REA doctor');
  const argv = ['doctor', '--json'];
  if (client) argv.splice(1, 0, '--client', client);

  let cmd;
  let cmdArgs;
  if (resolved.mode === 'npx') {
    cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    cmdArgs = ['-y', `${up.package}@${up.version}`, ...argv];
  } else {
    cmd = resolved.command;
    cmdArgs = [resolved.source, ...argv];
  }
  info(`执行：${relHome(cmd)} ${cmdArgs.join(' ')}`);
  if (resolved.mode === 'npx') warn('  npx 会联网按锁定版本获取包（写入 npm 缓存）');

  const r = spawnSync(cmd, cmdArgs, { encoding: 'utf8', timeout: Number(args.timeout ?? 240000) });
  if (r.error) {
    bad(`无法启动：${r.error.message}`);
    return 1;
  }

  let parsed = null;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    /* 不是 JSON 就原样截断输出 */
  }

  if (!parsed) {
    log((r.stdout ?? '').slice(0, 4000));
    if (r.stderr) log(`\n[stderr] ${String(r.stderr).slice(0, 1500)}`);
    return r.status ?? 0;
  }

  const brief = (v, n = 120) => {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s.length > n ? `${s.slice(0, n)}…` : s;
  };

  head('结论');
  const clients = parsed.clients ?? parsed.registration ?? null;
  if (clients && typeof clients === 'object') {
    for (const [k, v] of Object.entries(clients)) {
      info(`${k}：${brief(v, 200)}`);
    }
  }
  const providers = parsed.providers ?? parsed.engines ?? null;
  if (providers && typeof providers === 'object') {
    for (const [k, v] of Object.entries(providers)) {
      info(`${k}：${brief(v, 160)}`);
    }
  }
  if (parsed.tool_availability) {
    for (const [k, v] of Object.entries(parsed.tool_availability)) info(`工具组 ${k}：${brief(v, 200)}`);
  }
  if (parsed.warnings) warn(`warnings：${brief(parsed.warnings, 400)}`);
  if (parsed.errors) bad(`errors：${brief(parsed.errors, 400)}`);

  log('');
  ok(`doctor 退出码 ${r.status ?? 0}`);
  log('注：doctor 能证明「注册落在哪个文件、上游认为是否齐」，不能证明当前会话已连上——那要看宿主重启后的工具清单。');
  log('');
  return r.status ?? 0;
}

process.exit(main());
