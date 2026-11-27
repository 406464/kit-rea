/**
 * 读写 DSH（Cordis）的 `cordis.patch.yml`，只管我们自己那一条 MCP 注册。
 *
 * 结构（实测本机文件形态）：
 *
 *   - insert:
 *       - id: <entryId>
 *         name: "@deepseek-ai/dsh-mcp-client"
 *         config:
 *           serverName: rea
 *           transport: stdio
 *           command: <node>
 *           args: [<rea.mjs>, mcp]
 *           env: {...}
 *
 * 纪律：
 *   - 绝不开第二个 `- insert:` 块（历史上这类安装器最常犯的错）。
 *   - 别人已有一条同 id 的注册时**不动它**，报冲突让使用者决定。
 *   - 写之前先备份；首次安装前记下「这个文件原本存不存在」，卸载据此还原或删除。
 *   - 只改自己那一段，其它条目（别的 MCP）字节原样保留。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ENTRY_ID = 'rea-mcp';

/** 传家目录就补 .dsh，传的就是 .dsh 目录则原样用（两种调用都要成立）。 */
function resolveDshDir(p) {
  const abs = path.resolve(String(p));
  return path.basename(abs) === '.dsh' ? abs : path.join(abs, '.dsh');
}


export const MARKER_PREFIX = '# rea-kit:';
const STATE_DIR_NAME = '.rea-kit';

/**
 * 解析 DSH 配置根。优先级：显式参数 > 环境变量 DSH_HOME > ~/.dsh
 *
 * 这条优先级是修出来的事故：原先环境变量会压过显式传入的 home，
 * 结果自检把测试内容写进了真机配置里。显式参数必须说话算数。
 */
export function dshHome(home) {
  const base = home !== undefined && home !== null && home !== ''
    ? String(home)
    : (process.env.DSH_HOME || path.join(os.homedir(), '.dsh'));
  const dir = resolveDshDir(base);
  return {
    dir,
    configFile: path.join(dir, 'cordis.patch.yml'),
    stateDir: path.join(dir, STATE_DIR_NAME),
    stateFile: path.join(dir, STATE_DIR_NAME, 'state.json'),
  };
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
}

export function backupPathFor(file, s = stamp()) {
  let cand = `${file}.bak-rea-kit-${s}`;
  let n = 1;
  while (fs.existsSync(cand)) {
    cand = `${file}.bak-rea-kit-${s}-${String(n).padStart(2, '0')}`;
    n += 1;
  }
  return cand;
}


/** 护栏：调用方给出 mustBeInside 时，目标必须落在该目录内，否则拒绝写。 */
function guardAgainst(dh, mustBeInside) {
  if (!mustBeInside) return null;
  const root = path.resolve(String(mustBeInside));
  const target = path.resolve(dh.dir);
  const rel = path.relative(root, target);
  if (rel === '' || (rel && !rel.startsWith('..') && !path.isAbsolute(rel))) return null;
  return `拒绝写入：目标 ${target} 不在允许范围 ${root} 内（防止测试或误参数碰到真实配置）`;
}

function readIfExists(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

function readState(dh) {
  try {
    return JSON.parse(fs.readFileSync(dh.stateFile, 'utf8'));
  } catch {
    return null;
  }
}

/** 把一条 MCP 注册渲染成 cordis.patch.yml 里的缩进块（带我们的标记行）。 */
export function renderEntry({ entryId = ENTRY_ID, clientName, config, fingerprint }) {
  if (!config || !config.serverName) {
    throw new Error('renderEntry 需要 config.serverName：写空值会让整条注册失效');
  }
  if (!clientName) throw new Error('renderEntry 需要 clientName（宿主侧的 MCP client 包名）');
  const lines = [];
  lines.push(`    ${MARKER_PREFIX}${entryId} ${fingerprint}`);
  lines.push(`    - id: ${entryId}`);
  lines.push(`      name: ${JSON.stringify(clientName)}`);
  lines.push(`      config:`);
  lines.push(`        serverName: ${config.serverName}`);
  lines.push(`        transport: ${config.transport ?? 'stdio'}`);
  lines.push(`        command: ${JSON.stringify(config.command)}`);
  if (Array.isArray(config.args) && config.args.length) {
    lines.push(`        args:`);
    for (const a of config.args) lines.push(`          - ${JSON.stringify(a)}`);
  }
  if (config.env && Object.keys(config.env).length) {
    lines.push(`        env:`);
    for (const [k, v] of Object.entries(config.env)) {
      if (v === undefined || v === null || v === '') continue;
      lines.push(`          ${k}: ${JSON.stringify(String(v))}`);
    }
  }
  return lines.join('\n');
}

/** 找出属于我们的那段（标记行开始，吃到下一个同级条目或顶层键为止）。 */
export function findOurBlock(text, entryId = ENTRY_ID) {
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  const escaped = MARKER_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const markerRe = new RegExp(`^\\s*${escaped}${entryId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  const start = lines.findIndex((l) => markerRe.test(l));
  if (start < 0) return null;
  const sibling = /^\s{0,4}-\s+id:/;
  const topLevel = /^[^\s]/;
  let end = start + 1;
  while (end < lines.length) {
    const l = lines[end];
    const isOwnEntry = end === start + 1 && sibling.test(l);
    if (!isOwnEntry) {
      if (sibling.test(l)) break;
      if (topLevel.test(l)) break;
    }
    end += 1;
  }
  return { start, end, text: lines.slice(start, end).join('\n') };
}

/** 别人自己写的同 id 条目（不在我们块里）。 */
function findForeignEntry(text, entryId = ENTRY_ID) {
  if (!text) return false;
  const lines = text.split(/\r?\n/);
  const ours = findOurBlock(text, entryId);
  const re = new RegExp(`^\\s*-\\s+id:\\s*${entryId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:#.*)?$`);
  for (let i = 0; i < lines.length; i += 1) {
    if (!re.test(lines[i])) continue;
    if (ours && i >= ours.start && i < ours.end) continue;
    return true;
  }
  return false;
}

/**
 * 安装：把我们的注册块写进 cordis.patch.yml。
 *
 * @returns {{action:string, file:string, backup:string|null, fingerprint:string, warnings:string[]}}
 */
export function installDshEntry({ home, entryId = ENTRY_ID, clientName, config, fingerprint, dryRun = false, mustBeInside = '' }) {
  const dh = dshHome(home);
  const guard = guardAgainst(dh, mustBeInside);
  if (guard) {
    return { action: 'refused', file: dh.configFile, backup: null, fingerprint, dryRun, warnings: [guard] };
  }
  const warnings = [];
  const block = renderEntry({ entryId, clientName, config, fingerprint });
  const prev = readIfExists(dh.configFile);

  if (findForeignEntry(prev, entryId)) {
    return {
      action: 'conflict',
      file: dh.configFile,
      backup: null,
      fingerprint,
      dryRun,
      warnings: [`该文件里已有一条 id: ${entryId} 的注册，但不是本套件写的。不覆盖别人的配置——请先自行处理，或用 --entry-id 换个 id。`],
    };
  }

  const existing = findOurBlock(prev, entryId);
  if (existing && prev.includes(block)) {
    return { action: 'already-current', file: dh.configFile, backup: null, fingerprint, dryRun, warnings };
  }

  let next;
  if (prev === null) {
    next = `- insert:\n${block}\n`;
  } else if (existing) {
    const lines = prev.split(/\r?\n/);
    lines.splice(existing.start, existing.end - existing.start, block);
    next = lines.join('\n');
  } else if (/^\s*-\s+insert:\s*$/m.test(prev)) {
    // 已有 insert 列表：把我们的块追加到文件末尾（同级缩进），不再开第二个 - insert:
    const trimmed = prev.replace(/\s+$/, '');
    next = `${trimmed}\n${block}\n`;
  } else {
    // 文件有内容但没有 insert 列表：保守起见不猜结构
    return {
      action: 'refused',
      file: dh.configFile,
      backup: null,
      fingerprint,
      dryRun,
      warnings: ['目标文件里找不到 `- insert:` 列表，无法确定安全的插入位置。请手工加，或用 --dry-run 查看本套件生成的块。'],
    };
  }

  if (dryRun) {
    return { action: 'dry-run', file: dh.configFile, backup: null, fingerprint, dryRun, warnings, preview: next };
  }

  try {
    fs.mkdirSync(dh.dir, { recursive: true });
  } catch (e) {
    return { action: 'failed', file: dh.configFile, backup: null, fingerprint, dryRun, warnings: [`无法创建配置目录：${e.message}`] };
  }

  // 首次写入前记下原始状态，卸载据此还原或删除
  const state = readState(dh) ?? {};
  if (!Object.prototype.hasOwnProperty.call(state, 'preExisted')) {
    state.preExisted = prev !== null;
    if (prev !== null) {
      try {
        fs.mkdirSync(dh.stateDir, { recursive: true });
        const orig = path.join(dh.stateDir, 'original-cordis.patch.yml');
        fs.writeFileSync(orig, prev, 'utf8');
        state.originalFile = orig;
      } catch (e) {
        warnings.push(`原始快照失败（卸载将退化为按备份还原）：${e.message}`);
        state.preExisted = false;
      }
    }
  }

  let backup = null;
  if (prev !== null) {
    backup = backupPathFor(dh.configFile);
    try {
      fs.copyFileSync(dh.configFile, backup);
    } catch (e) {
      warnings.push(`备份失败（继续写入，请自行确认原文件）：${e.message}`);
      backup = null;
    }
  }

  try {
    fs.writeFileSync(dh.configFile, next, 'utf8');
  } catch (e) {
    return { action: 'failed', file: dh.configFile, backup, fingerprint, dryRun, warnings: [...warnings, `写入失败：${e.message}`] };
  }

  try {
    fs.mkdirSync(dh.stateDir, { recursive: true });
    fs.writeFileSync(
      dh.stateFile,
      JSON.stringify({ ...state, version: 1, installedAt: new Date().toISOString(), entryId, fingerprint, configFile: dh.configFile }, null, 2),
      'utf8',
    );
  } catch (e) {
    warnings.push(`状态文件写入失败（不影响注册本身）：${e.message}`);
  }

  return { action: prev === null ? 'created' : 'updated', file: dh.configFile, backup, fingerprint, dryRun, warnings };
}

/** 卸载：还原原始文件，或只摘掉我们那段。 */
export function uninstallDshEntry({ home, entryId = ENTRY_ID, dryRun = false, mustBeInside = '' }) {
  const dh = dshHome(home);
  const guard = guardAgainst(dh, mustBeInside);
  if (guard) {
    return { action: 'refused', file: dh.configFile, restored: null, removed: false, dryRun, warnings: [guard] };
  }
  const warnings = [];
  const prev = readIfExists(dh.configFile);
  const state = readState(dh);
  if (prev === null) {
    if (!dryRun) {
      try {
        fs.rmSync(dh.stateFile, { force: true });
        fs.rmSync(dh.stateDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    return { action: 'not-installed', file: dh.configFile, restored: null, removed: false, dryRun, warnings };
  }

  const ours = findOurBlock(prev, entryId);
  if (!ours) {
    warnings.push('文件里没有带本套件标记的注册段；未改动任何字节。');
    return { action: 'no-our-block', file: dh.configFile, restored: null, removed: false, dryRun, warnings };
  }

  const stateUnusable = !state || !Object.prototype.hasOwnProperty.call(state, 'preExisted');
  const original = state?.preExisted === true && state.originalFile && fs.existsSync(state.originalFile) ? state.originalFile : null;
  const backups = listBackups(dh);
  // 状态丢失时：只有确认「没有别人的内容」才删文件，否则从最早的备份还原
  const foreign = stateUnusable && original === null && backups.length && !state ? true : false;

  if (dryRun) {
    return { action: original ? 'would-restore-original' : 'would-remove-block', file: dh.configFile, restored: original, removed: !original, dryRun, warnings };
  }

  try {
    if (original) {
      fs.copyFileSync(original, dh.configFile);
    } else if (foreign) {
      warnings.push('状态文件缺失且存在备份：不删除整个配置文件，只摘掉我们那一段');
      const lines = prev.split(/\r?\n/);
      lines.splice(ours.start, ours.end - ours.start);
      fs.writeFileSync(dh.configFile, lines.join('\n'), 'utf8');
    } else {
      const lines = prev.split(/\r?\n/);
      lines.splice(ours.start, ours.end - ours.start);
      const stripped = lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
      if (stripped === '' || stripped === '- insert:') {
        fs.rmSync(dh.configFile, { force: true });
      } else {
        fs.writeFileSync(dh.configFile, `${stripped}\n`, 'utf8');
      }
    }
    if (stateUnusable) {
      for (const b of backups) fs.rmSync(b, { force: true });
    }
    if (original) fs.rmSync(original, { force: true });
    fs.rmSync(dh.stateFile, { force: true });
    fs.rmSync(dh.stateDir, { recursive: true, force: true });
  } catch (e) {
    return { action: 'failed', file: dh.configFile, restored: original, removed: false, dryRun, warnings: [...warnings, `回滚失败：${e.message}`] };
  }

  return { action: original ? 'restored-original' : 'removed-block', file: dh.configFile, restored: original, removed: !original, dryRun, warnings };
}

function listBackups(dh) {
  try {
    return fs
      .readdirSync(dh.dir)
      .filter((f) => f.includes('.bak-rea-kit-'))
      .map((f) => path.join(dh.dir, f))
      .sort();
  } catch {
    return [];
  }
}

export function readDshEntry({ home, entryId = ENTRY_ID }) {
  const dh = dshHome(home);
  const text = readIfExists(dh.configFile);
  if (text === null) return { exists: false, file: dh.configFile, block: null, fingerprint: null, backups: [] };
  const ours = findOurBlock(text, entryId);
  const m = ours ? ours.text.match(/# rea-kit:[^\s]+ ([0-9a-f]{6,64})/) : null;
  return {
    exists: Boolean(ours),
    file: dh.configFile,
    block: ours?.text ?? null,
    fingerprint: m?.[1] ?? null,
    foreign: findForeignEntry(text, entryId),
    backups: listBackups(dh).map((p) => path.basename(p)),
  };
}

function unquote(v) {
  const s = String(v).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
}

/**
 * 读宿主注册里那条 rea 的 command / args / env。
 * 用途：本机已经接好 REA（哪怕不是本套件写的）时，套件要能**发现**它，
 * 而不是搜不到 npm 标准位置就报「入口缺失、引擎一个都没设」。
 */
export function readRegistration({ home, entryId = ENTRY_ID }) {
  const dh = dshHome(home);
  const text = readIfExists(dh.configFile);
  if (text === null) return null;
  const lines = text.split(/\r?\n/);
  const entryRe = new RegExp(`^\\s*-\\s+id:\\s*${entryId}\\b`);
  const idx = lines.findIndex((l) => entryRe.test(l));
  if (idx < 0) return null;
  const baseIndent = (lines[idx].match(/^\s*/) ?? [''])[0].length;
  const oursRange = findOurBlock(text, entryId);
  const isOurs = Boolean(oursRange && idx >= oursRange.start && idx < oursRange.end);
  const out = { command: null, args: [], env: {}, name: null, serverName: null, ours: isOurs, file: dh.configFile, line: idx };
  let mode = '';
  for (let i = idx + 1; i < lines.length; i += 1) {
    const l = lines[i];
    if (!l.trim()) continue;
    const ind = (l.match(/^\s*/) ?? [''])[0].length;
    if (ind <= baseIndent) break;
    if (/^\s*#\s*rea-kit:/.test(l)) {
      out.ours = true;
      continue;
    }
    const item = l.match(/^\s*-\s+(.+)$/);
    if (item && mode === 'args') {
      out.args.push(unquote(item[1]));
      continue;
    }
    const kv = l.match(/^\s*([A-Za-z_][\w.-]*):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const val = kv[2];
    if (val === '') {
      mode = key;
      continue;
    }
    mode = '';
    if (key === 'command') out.command = unquote(val);
    else if (key === 'name') out.name = unquote(val);
    else if (key === 'serverName') out.serverName = unquote(val);
    else if (mode === 'env' || /^[A-Z][A-Z0-9_]*$/.test(key)) out.env[key] = unquote(val);
  }
  return out;
}
