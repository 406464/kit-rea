#!/usr/bin/env node
/**
 * 端到端探针：按宿主配置里那份服务定义**真的起一个服务**，走 MCP 握手，
 * 让服务自己报出工具清单与引擎可用性。
 *
 * 为什么要它：`verify.mjs` 只能证明「配置写得对」，证明不了「这个进程起得来、
 * 工具真在里面」。这一步是补的那一环——不碰宿主界面，不开 GUI。
 *
 * 用法：
 *   node scripts/probe-config.mjs                       # 默认探 TRAE 用户级 mcp.json
 *   node scripts/probe-config.mjs --config <路径> --name rea
 *   node scripts/probe-config.mjs --call open_binary --target <本地文件>
 *
 * 只读：探针只发 initialize / tools/list / binary_session（默认），
 * 不会去改宿主配置；起的服务在退出时杀掉。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { traeLayout, readTraeRegistration } from '../lib/trae.mjs';
import { parseArgs, head, ok, bad, info, warn, log, relHome } from '../lib/cli.mjs';

function resolveTarget(args) {
  if (args.config) {
    const file = path.resolve(String(args.config));
    if (!fs.existsSync(file)) return { error: `配置文件不存在：${file}` };
    return { file };
  }
  const lay = args['trae-user'] ? traeLayout({ traeUser: String(args['trae-user']) }) : traeLayout();
  if (!fs.existsSync(lay.configFile)) return { error: `没有那个配置文件：${lay.configFile}（先跑 install.mjs --host trae）` };
  return { file: lay.configFile };
}

function pickServer(cfg, name) {
  const servers = cfg?.mcpServers ?? cfg?.config?.mcpServers ?? {};
  const key = name ?? Object.keys(servers)[0];
  const def = servers[key];
  if (!def) return { error: `配置里找不到服务 ${key}（现有：${Object.keys(servers).join(' , ') || '无'}）` };
  return { key, def };
}

function rpc(child, state, method, params, isNotification = false) {
  const msg = { jsonrpc: '2.0', method, params: params ?? {} };
  if (isNotification) {
    child.stdin.write(JSON.stringify(msg) + '\n');
    return Promise.resolve(null);
  }
  msg.id = state.nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      state.pending.delete(msg.id);
      reject(new Error(`${method} 超时（45s）`));
    }, 45000);
    state.pending.set(msg.id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify(msg) + '\n');
  });
}

async function main() {
  const args = parseArgs();
  head('REA 套件 · 配置探针');

  const t = resolveTarget(args);
  if (t.error) {
    bad(t.error);
    return 1;
  }
  const cfg = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  const picked = pickServer(cfg, args.name ? String(args.name) : 'rea');
  if (picked.error) {
    bad(picked.error);
    return 1;
  }
  const def = picked.def;
  info(`配置：${relHome(t.file)} · 服务 ${picked.key}`);
  info(`定义：type=${def.type ?? '(未写)'} command=${relHome(String(def.command))} args=${JSON.stringify((def.args ?? []).map((a) => relHome(String(a))))} env=${Object.keys(def.env ?? {}).length} 项`);

  if (!def.command || !fs.existsSync(def.command)) {
    bad(`command 不存在：${def.command}`);
    return 1;
  }

  const child = spawn(def.command, def.args ?? [], {
    env: { ...process.env, ...(def.env ?? {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const state = { nextId: 1, pending: new Map() };
  let buf = '';
  let errTail = '';

  child.stdout.on('data', (c) => {
    buf += c.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      if (m.id && state.pending.has(m.id)) {
        const p = state.pending.get(m.id);
        state.pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error) p.reject(new Error(JSON.stringify(m.error)));
        else p.resolve(m.result);
      }
    }
  });
  child.stderr.on('data', (c) => {
    errTail = (errTail + c.toString('utf8')).slice(-4000);
  });
  child.on('error', (e) => {
    bad(`起进程失败：${e.message}`);
  });

  let code = 0;
  try {
    const init = await rpc(child, state, 'initialize', {
      protocolVersion: '2025-06-18',
      clientInfo: { name: 'rea-kit-probe', version: '0.1.0' },
      capabilities: {},
    });
    ok(`握手成功：${init?.serverInfo?.name ?? '?'} ${init?.serverInfo?.version ?? '?'}（protocol ${init?.protocolVersion ?? '?'}）`);
    await rpc(child, state, 'notifications/initialized', {}, true);

    const tools = await rpc(child, state, 'tools/list', {});
    const names = (tools?.tools ?? []).map((x) => x.name);
    info(`工具清单：${names.length} 个`);
    for (const need of ['open_binary', 'analyze_function', 'procedure_pseudo_code']) {
      if (names.includes(need)) ok(`  关键工具在位：${need}`);
      else warn(`  缺工具：${need}（这一版没提供，别按旧文档调用）`);
    }

    const sess = await rpc(child, state, 'tools/call', { name: 'binary_session', arguments: {} });
    const text = (sess?.content ?? []).map((c) => c.text ?? '').join('');
    const j = JSON.parse(text);
    const gh = (j?.result?.analysis_provider_candidates ?? []).find((c) => c?.provider?.id === 'ghidra');
    const st = gh?.availability?.status ?? 'unknown';
    const dg = gh?.availability?.diagnostics ?? {};
    if (st === 'available') ok(`Ghidra：available（${dg.provider_version ?? '?'}，java ${dg.java_version ?? '?'}）`);
    else bad(`Ghidra：${st}${gh?.availability?.reason ? `（${gh.availability.reason}）` : ''}`);
    const checks = dg.checks ?? [];
    if (checks.length) info(`  自检项：${checks.map((c) => `${c.name}=${c.ok ? 'ok' : 'FAIL'}`).join(' , ')}`);
    const ident = j?.result?.server_identity;
    if (ident?.package) info(`  包：${ident.package.name}@${ident.package.version} · 目录工具数 ${ident?.catalog?.counts?.mcp_tools ?? '?'}`);
    if (st !== 'available') {
      warn('  引擎在这个进程里不可用：多半是 env 没进配置，而不是宿主没加载');
      code = 1;
    }
  } catch (e) {
    bad(`探针失败：${e.message}`);
    if (errTail) log(`stderr 尾部：\n${errTail.slice(-1200)}`);
    code = 1;
  } finally {
    child.kill();
  }

  log('');
  if (code === 0) ok('这份配置能起一个可用的 REA 服务（工具清单与引擎都由服务自己报出）');
  else bad('探针未通过：按上面每一条处理');
  log('');
  return code;
}

process.exit(await main());
