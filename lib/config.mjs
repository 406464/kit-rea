/**
 * 解析上游 REA 包的位置与版本，产出一份 stdio 启动配置。
 *
 * 三条获取路径，按优先级：
 *   1) 使用者显式指定：--rea-dir / --rea-entry / 环境变量 REA_ENTRY
 *   2) 本机已装：node_modules/rea-agents/scripts/rea.mjs（局部或全局）或 PATH 上的 rea
 *   3) 兜底：npx -y rea-agents@<pinned>（**锁版本**，不浮动）
 *
 * 注意：这里读到的绝对路径只存在于运行期与本机输出里，
 * 绝不写进随包分发的任何文件（scripts/scrub.mjs 会拦）。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readRegistration } from './dsh.mjs';

export function readUpstream(pkgDir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const up = pkg._upstream ?? {};
  if (!up.package || !up.pinnedVersion || !up.entrypoint) {
    throw new Error('package.json 的 _upstream 缺少 package / pinnedVersion / entrypoint');
  }
  return {
    package: up.package,
    version: up.pinnedVersion,
    entrypoint: up.entrypoint,
    repo: up.repo ?? '',
  };
}

function existsFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** 在常见位置找已安装的 rea-agents 入口。 */
function findInstalledEntry(pkgDir, up, extraDirs = []) {
  const candidates = [];
  for (const dir of extraDirs) {
    if (!dir) continue;
    candidates.push(path.join(dir, up.entrypoint));
    candidates.push(path.join(dir, 'node_modules', up.package, up.entrypoint));
  }
  candidates.push(path.join(pkgDir, 'node_modules', up.package, up.entrypoint));
  for (const root of [process.env.APPDATA, process.env.LOCALAPPDATA, '/usr/local/lib/node_modules', '/usr/lib/node_modules']) {
    if (!root) continue;
    candidates.push(path.join(root, 'node_modules', up.package, up.entrypoint));
  }
  // npm root -g 有时不在上面几个位置里
  try {
    const grc = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', timeout: 15000 }).trim();
    if (grc) candidates.push(path.join(grc, up.package, up.entrypoint));
  } catch {
    /* 没有 npm 就走后面的 npx 兜底 */
  }
  for (const c of candidates) {
    if (existsFile(c)) return c;
  }
  return null;
}

/**
 * 决定用什么方式起 REA。
 *
 * @param {object} opts
 * @param {string} opts.pkgDir
 * @param {string} [opts.reaDir]      显式：装好的 rea-agents 包目录或其 node_modules 根
 * @param {string} [opts.entry]       显式：直接给 rea.mjs 的路径
 * @param {string[]} [opts.searchDirs] 额外搜索目录
 * @returns {{mode:string, command:string, args:string[], source:string, version:string, note:string}}
 */
export function resolveRea(opts) {
  const up = readUpstream(opts.pkgDir);
  const explicitEntry = opts.entry || process.env.REA_ENTRY || '';
  if (explicitEntry) {
    if (!existsFile(explicitEntry)) {
      return { mode: 'invalid', command: '', args: [], source: explicitEntry, version: up.version, note: `指定的入口不存在：${explicitEntry}` };
    }
    return { mode: 'explicit', command: process.execPath, args: [explicitEntry], source: explicitEntry, version: up.version, note: '使用显式指定的入口' };
  }

  const searchDirs = [opts.reaDir || process.env.REA_HOME, ...(opts.searchDirs ?? [])].filter(Boolean);
  const found = findInstalledEntry(opts.pkgDir, up, searchDirs);
  if (found) {
    return { mode: 'installed', command: process.execPath, args: [found], source: found, version: up.version, note: '复用本机已装的 REA 入口' };
  }

  return {
    mode: 'npx',
    command: process.platform === 'win32' ? 'npx.cmd' : 'npx',
    args: ['-y', `${up.package}@${up.version}`],
    source: `${up.package}@${up.version}`,
    version: up.version,
    note: '本机未找到已装入口：按锁定版本经 npx 获取（会写入 npm 缓存）',
  };
}

/**
 * 组装一份通用 stdio 配置（贴进任何 MCP 客户端都能用）。
 *
 * @param {{command:string, args:string[]}} resolved
 * @param {Record<string,string>} [env] 引擎环境变量（只带使用者已设的那些）
 */
export function stdioConfig(resolved, env = {}, extraArgs = ['mcp']) {
  const args = [...resolved.args];
  if (resolved.mode === 'npx') {
    args.push('mcp');
  } else {
    // 注册里可能已经带了子命令，重复追加会让上游收到两个 mcp
    for (const a of extraArgs) if (!args.includes(a)) args.push(a);
  }
  const cleanEnv = Object.fromEntries(Object.entries(env).filter(([, v]) => v));
  const out = { command: resolved.command, args };
  if (Object.keys(cleanEnv).length) out.env = cleanEnv;
  return out;
}

/**
 * 带服务名的宿主配置（写进 cordis.patch.yml 的那种形态）。
 * serverName 必须有值：写进 YAML 变成 `serverName: undefined` 会让整条注册失效。
 */
export function serverScopedConfig(resolved, env = {}, serverName = 'rea') {
  const cfg = stdioConfig(resolved, env);
  return { serverName, transport: 'stdio', command: cfg.command, args: cfg.args, ...(cfg.env ? { env: cfg.env } : {}) };
}

/**
 * 从当前进程环境里挑出 REA 认的引擎变量（值原样保留，仅用于本机输出）。
 */
export function collectEngineEnv(names) {
  const out = {};
  for (const n of names) {
    if (process.env[n]) out[n] = process.env[n];
  }
  return out;
}

/**
 * 一站式解析：入口 + 引擎环境 + 来源标注。
 *
 * 关键补救：本机已经把 REA 接在某个宿主里（哪怕不是本套件写的），
 * 套件也必须能**发现**它——否则会在明明可用的机器上报「入口缺失、引擎一个都没设」。
 * 优先级：显式指定 > 本机已装 > 宿主现有注册 > npx 兜底。
 */
export function resolveLaunch(opts = {}) {
  const home = opts.home ?? os.homedir();
  const registration = readRegistration({ home }) ?? null;
  const names = opts.engineNames ?? [];

  let resolved = resolveRea({
    pkgDir: opts.pkgDir,
    reaDir: opts.reaDir,
    entry: opts.entry,
    searchDirs: opts.searchDirs,
  });

  if (resolved.mode === 'npx' && registration && registration.command) {
    const entryPath = (registration.args ?? []).find((a) => existsFile(a));
    if (existsFile(registration.command) && entryPath) {
      resolved = {
        mode: 'registered',
        command: registration.command,
        args: [...registration.args],
        source: entryPath,
        version: resolved.version,
        note: `复用 ${registration.file} 里已有注册指向的入口（不是本套件写的注册，本套件不会改它）`,
      };
    }
  }

  const env = {};
  const envFrom = {};
  for (const n of names) {
    if (process.env[n]) {
      env[n] = process.env[n];
      envFrom[n] = 'process';
    } else if (registration?.env?.[n]) {
      env[n] = registration.env[n];
      envFrom[n] = 'registration';
    }
  }
  return { resolved, env, envFrom, registration };
}
