#!/usr/bin/env node
/**
 * 生成一份可直接粘进任何 stdio MCP 客户端的配置。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRea, stdioConfig, readUpstream, collectEngineEnv } from '../lib/config.mjs';
import { ENGINE_ENV } from '../lib/engines.mjs';
import { parseArgs, log, head, info, warn } from '../lib/cli.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function main() {
  const args = parseArgs();
  const up = readUpstream(PKG_DIR);
  const resolved = resolveRea({
    pkgDir: PKG_DIR,
    reaDir: args['rea-dir'] ? String(args['rea-dir']) : undefined,
    entry: args['rea-entry'] ? String(args['rea-entry']) : undefined,
  });
  const env = collectEngineEnv(ENGINE_ENV.map((e) => e.name));

  head('REA stdio 配置');
  if (resolved.mode === 'npx') {
    warn(resolved.note);
    info(`锁定版本：${up.package}@${up.version}`);
  } else if (resolved.mode === 'invalid') {
    warn(resolved.note);
  } else {
    info(`入口：${resolved.source}`);
  }

  const cfg = stdioConfig(resolved, env);
  const asJson = JSON.stringify({ rea: { command: cfg.command, args: cfg.args, ...(cfg.env ? { env: cfg.env } : {}) } }, null, 2);
  log('\n--- 贴进宿主配置（JSON，服务名 rea）---\n');
  log(asJson);
  log('\n--- YAML（DSH / Cordis 形态）---\n');
  log(`- id: rea-mcp`);
  log(`  name: "@deepseek-ai/dsh-mcp-client"`);
  log(`  config:`);
  log(`    serverName: rea`);
  log(`    transport: stdio`);
  log(`    command: ${JSON.stringify(cfg.command)}`);
  log(`    args:`);
  for (const a of cfg.args) log(`      - ${JSON.stringify(a)}`);
  if (cfg.env) {
    log(`    env:`);
    for (const [k, v] of Object.entries(cfg.env)) log(`      ${k}: ${JSON.stringify(v)}`);
  }
  log('');
  warn('这份输出含本机绝对路径：只用于贴进配置，不要转存、不要分享。');
  return 0;
}

process.exit(main());
