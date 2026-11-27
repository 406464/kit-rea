#!/usr/bin/env node
/**
 * 装前体检（只读）：条件够不够，缺什么，该先补什么。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readUpstream, resolveLaunch } from '../lib/config.mjs';
import { ENGINE_ENV, detectEngines } from '../lib/engines.mjs';
import { findHostsPresent } from '../lib/hosts.mjs';
import { dshHome } from '../lib/dsh.mjs';
import { parseArgs, log, head, ok, bad, info, warn } from '../lib/cli.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function main() {
  const args = parseArgs();
  head('REA 套件 · 环境体检');
  const results = [];
  const add = (level, name, detail, advice = '') => results.push({ level, name, detail, advice });

  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) add('PASS', 'Node.js', `v${process.versions.node}`);
  else add('FAIL', 'Node.js', `v${process.versions.node}`, '需要 Node.js >= 18');

  let up = null;
  try {
    up = readUpstream(PKG_DIR);
    add('PASS', '上游版本锁定', `${up.package}@${up.version}`);
  } catch (e) {
    add('FAIL', '上游版本锁定', e.message, 'package.json 的 _upstream 必须含 package / pinnedVersion / entrypoint');
  }

  const npmWhere = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npmNear = fs.existsSync(path.join(path.dirname(process.execPath), npmWhere));
  const npmPath = (() => {
    const r = spawnSync(npmNear ? path.join(path.dirname(process.execPath), npmWhere) : npmWhere, ['--version'], { encoding: 'utf8', timeout: 20000 });
    return r.status === 0 ? String(r.stdout).trim() : null;
  })();
  if (npmPath) add('PASS', 'npm 可用', npmPath);
  else add('WARN', 'npm 可用', '未找到可用的 npm', '没有 npm 就用本机已装的 REA 入口：--rea-dir / --rea-entry / REA_ENTRY');

  const launch = resolveLaunch({
    pkgDir: PKG_DIR,
    reaDir: args['rea-dir'] ? String(args['rea-dir']) : undefined,
    entry: args['rea-entry'] ? String(args['rea-entry']) : undefined,
    engineNames: ENGINE_ENV.map((e) => e.name),
  });
  const resolved = launch.resolved;
  if (resolved.mode === 'installed' || resolved.mode === 'explicit' || resolved.mode === 'registered') add('PASS', 'REA 入口', `已找到（${resolved.mode}）${resolved.mode === 'registered' ? '：来自宿主现有注册，本套件不会改它' : ''}`);
  else if (resolved.mode === 'npx') add('WARN', 'REA 入口', '本机没有已装入口：将按锁定版本经 npx 获取（首次联网并写 npm 缓存）', '离线机器请先在能联网的机器上装好，再用 --rea-dir 指过来');
  else add('FAIL', 'REA 入口', resolved.note, '检查 --rea-entry 指向的路径');

  const present = findHostsPresent();
  if (present.length) add('PASS', '探测到的宿主', present.join(' , '));
  else add('WARN', '探测到的宿主', '没探测到 .dsh / .trae-cn', '装过宿主再跑，或用 --host <id> 明确指定');

  const dh = dshHome();
  try {
    fs.accessSync(dh.dir, fs.constants.R_OK);
    if (fs.existsSync(dh.configFile)) {
      try {
        fs.accessSync(dh.configFile, fs.constants.W_OK);
        add('PASS', 'DSH 配置可写', dh.configFile);
      } catch (e) {
        add('FAIL', 'DSH 配置可写', `${dh.configFile}（${e.code ?? e.message}）`, '该文件属于当前用户才改得动；不要用管理员权限硬写');
      }
    } else {
      add('INFO', 'DSH 配置文件', '尚不存在（安装时会创建）');
    }
  } catch {
    add('INFO', 'DSH 配置目录', `${dh.dir} 不存在（安装时会创建）`);
  }

  const engines = detectEngines(launch.env);
  const okE = engines.filter((e) => e.state === 'ok');
  const badE = engines.filter((e) => e.state === 'bad-path');
  const unsetReq = engines.filter((e) => e.kind === 'required' && e.state === 'unset');
  if (badE.length) add('FAIL', '引擎路径', badE.map((e) => `${e.name} 指向不存在的 ${e.value}`).join(' , '), '修正或删除该环境变量后重跑');
  else if (okE.length) add('PASS', '引擎路径', `已就位 ${okE.length} 个：${okE.map((e) => e.name).join(' , ')}`);
  else add('INFO', '引擎路径', '一个都没设（静态类任务不需要引擎）');
  if (unsetReq.length) add('INFO', '未设置的必需引擎', `${unsetReq.map((e) => e.name).join(' , ')} —— 只影响对应任务族`);
  if (engines.some((e) => e.name === 'GHIDRA_INSTALL_DIR' && e.state === 'unset')) {
    add('INFO', '平台提示', `当前 ${os.platform()}：Hopper 只在 macOS 可用；Windows/Linux 的原生深分析走 Ghidra 或 Kuna`, '');
  }

  add('INFO', '包路径', PKG_DIR);

  head('结论');
  let fail = 0;
  let caution = 0;
  for (const r of results) {
    if (r.level === 'PASS') ok(`${r.name}：${r.detail}`);
    else if (r.level === 'FAIL') {
      bad(`${r.name}：${r.detail}`);
      if (r.advice) warn(`  处置：${r.advice}`);
      fail += 1;
    } else if (r.level === 'WARN') {
      warn(`${r.name}：${r.detail}`);
      if (r.advice) warn(`  处置：${r.advice}`);
      caution += 1;
    } else info(`${r.name}：${r.detail}`);
  }
  log('');
  if (fail) warn(`NO-GO：${fail} 项 FAIL，先处理再安装。`);
  else if (caution) warn('GO-WITH-CAUTION：可以安装，但上面 WARN 项会在后续断言里露出来。');
  else ok('GO：条件齐，可以安装。');
  log('');
  return fail ? 1 : 0;
}

process.exit(main());
