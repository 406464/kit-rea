/**
 * TRAE 的 MCP 注册读写。
 *
 * 落点（从 TRAE 1.107.1 的 workbench bundle 里读出来的事实，不是猜的）：
 *   - 用户级：joinPath(userSettingsResource, '..', 'mcp.json')
 *            = <userData>/User/mcp.json，例如 %APPDATA%\Trae CN\User\mcp.json
 *   - 工作区级：<项目>\.trae\mcp.json
 *   两处都用同一份 JSON 形态：{ "mcpServers": { "<name>": { command, args, env, ... } } }
 *
 * 纪律与 DSH 那条一致：
 *   - 写前备份；首次写入前记下「这个文件原本存不存在 / 原内容」
 *   - 文件里已有一个同名但不是本套件写的服务 → 拒绝覆盖，报 conflict
 *   - 卸载优先还原原始文件，否则只摘掉我们那一个键
 *   - 我们自己的指纹记在 <userData>/User/.rea-kit/state.json，
 *     **不往 mcp.json 里塞自定义键**（宿主可能对未知字段做校验）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SERVER_NAME = 'rea';
const STATE_DIR_NAME = '.rea-kit';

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

function existsFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * 候选用户数据目录。显式 --trae-user 优先；否则按发行版常见名字扫。
 */
export function traeLayout(opts = {}) {
  const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const names = ['Trae CN', 'TRAE SOLO CN', 'Trae', 'TRAE'];
  const candidates = [];
  if (opts.traeUser) candidates.push(path.resolve(String(opts.traeUser)));
  if (process.env.TRAE_USER_DIR) candidates.push(path.resolve(process.env.TRAE_USER_DIR));
  for (const n of names) candidates.push(path.join(appdata, n, 'User'));

  const existing = candidates.filter((c) => fs.existsSync(c));
  const userDir = existing[0] ?? candidates[0];
  return {
    userDir,
    configFile: path.join(userDir, 'mcp.json'),
    stateDir: path.join(userDir, STATE_DIR_NAME),
    stateFile: path.join(userDir, STATE_DIR_NAME, 'state.json'),
    candidates,
    discovered: existing.length > 0,
  };
}

export function projectLayout(projectDir) {
  const dir = path.resolve(String(projectDir));
  return { userDir: dir, configFile: path.join(dir, '.trae', 'mcp.json'), stateDir: path.join(dir, '.rea-kit'), stateFile: path.join(dir, '.rea-kit', 'state.json'), discovered: fs.existsSync(dir) };
}

function readJson(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (!text.trim()) return { data: {}, text };
    return { data: JSON.parse(text), text };
  } catch (e) {
    return { error: e, text: null };
  }
}

function readState(lay) {
  try {
    return JSON.parse(fs.readFileSync(lay.stateFile, 'utf8'));
  } catch {
    return null;
  }
}

export function readTraeRegistration(lay, serverName = SERVER_NAME) {
  const r = readJson(lay.configFile);
  if (r.error || !r.data) return { exists: false, file: lay.configFile, error: r.error ? r.error.message : null, servers: [] };
  const servers = Object.keys(r.data.mcpServers ?? {});
  const state = readState(lay);
  return {
    exists: servers.includes(serverName),
    file: lay.configFile,
    servers,
    ours: Boolean(state && state.serverName === serverName && state.fingerprint),
    fingerprint: state?.serverName === serverName ? state.fingerprint : null,
    backups: listBackups(lay),
  };
}

function listBackups(lay) {
  try {
    return fs.readdirSync(path.dirname(lay.configFile)).filter((f) => f.includes('.bak-rea-kit-')).sort();
  } catch {
    return [];
  }
}

/**
 * 安装：把服务写进 mcp.json。
 */
export function installTraeEntry({ lay, serverName = SERVER_NAME, definition, fingerprint, dryRun = false, mustBeInside = '' }) {
  const warnings = [];
  if (mustBeInside) {
    const root = path.resolve(mustBeInside);
    const rel = path.relative(root, path.resolve(lay.userDir));
    if (rel !== '' && (rel.startsWith('..') || path.isAbsolute(rel))) {
      return { action: 'refused', file: lay.configFile, backup: null, fingerprint, dryRun, warnings: [`拒绝写入：目标 ${path.resolve(lay.userDir)} 不在允许范围 ${root} 内`] };
    }
  }
  if (!definition || !definition.command || !Array.isArray(definition.args)) {
    return { action: 'refused', file: lay.configFile, backup: null, fingerprint, dryRun, warnings: ['服务定义缺少 command 或 args'] };
  }

  const r = readJson(lay.configFile);
  if (r.error && existsFile(lay.configFile)) {
    return { action: 'refused', file: lay.configFile, backup: null, fingerprint, dryRun, warnings: [`现有 mcp.json 解析失败，不做任何改动：${r.error.message}`] };
  }
  const existed = existsFile(lay.configFile);
  const data = r.data ?? {};
  const servers = data.mcpServers ?? {};

  const state = readState(lay);
  if (servers[serverName] && !(state && state.serverName === serverName)) {
    return { action: 'conflict', file: lay.configFile, backup: null, fingerprint, dryRun, warnings: [`${lay.configFile} 里已有名为 ${serverName} 的服务，但不是本套件写的。不覆盖别人的配置。`] };
  }

  // 幂等短路：服务已经一字不差地在位，就不要再写一遍、也不要再堆一个备份
  if (existed && state && state.serverName === serverName && JSON.stringify(servers[serverName] ?? null) === JSON.stringify(definition)) {
    return { action: 'already-current', file: lay.configFile, backup: null, fingerprint, dryRun, warnings };
  }

  const next = { ...data, mcpServers: { ...servers, [serverName]: definition } };
  const outText = `${JSON.stringify(next, null, 2)}\n`;

  if (dryRun) return { action: 'dry-run', file: lay.configFile, backup: null, fingerprint, dryRun, warnings, preview: outText };

  try {
    fs.mkdirSync(path.dirname(lay.configFile), { recursive: true });
  } catch (e) {
    return { action: 'failed', file: lay.configFile, backup: null, fingerprint, dryRun, warnings: [`无法创建目录：${e.message}`] };
  }

  const baseState = state && Object.prototype.hasOwnProperty.call(state, 'preExisted') ? state : { preExisted: existed };
  if (baseState.preExisted && existed) {
    try {
      fs.mkdirSync(lay.stateDir, { recursive: true });
      const orig = path.join(lay.stateDir, 'original-mcp.json');
      fs.writeFileSync(orig, r.text, 'utf8');
      baseState.originalFile = orig;
    } catch (e) {
      warnings.push(`原始快照失败（卸载将退化为按备份还原）：${e.message}`);
    }
  }

  let backup = null;
  if (existed) {
    backup = backupPathFor(lay.configFile);
    try {
      fs.copyFileSync(lay.configFile, backup);
    } catch (e) {
      warnings.push(`备份失败（继续写入）：${e.message}`);
      backup = null;
    }
  }

  try {
    fs.writeFileSync(lay.configFile, outText, 'utf8');
  } catch (e) {
    return { action: 'failed', file: lay.configFile, backup, fingerprint, dryRun, warnings: [...warnings, `写入失败：${e.message}`] };
  }

  try {
    fs.mkdirSync(lay.stateDir, { recursive: true });
    fs.writeFileSync(lay.stateFile, JSON.stringify({ ...baseState, version: 1, installedAt: new Date().toISOString(), configFile: lay.configFile, serverName, fingerprint, definition }, null, 2), 'utf8');
  } catch (e) {
    warnings.push(`状态文件写入失败（不影响注册本身）：${e.message}`);
  }

  return { action: existed ? 'updated' : 'created', file: lay.configFile, backup, fingerprint, dryRun, warnings };
}

/** 卸载：还原原始文件或只摘掉我们那个键。 */
export function uninstallTraeEntry({ lay, serverName = SERVER_NAME, dryRun = false, mustBeInside = '' }) {
  const warnings = [];
  if (mustBeInside) {
    const root = path.resolve(mustBeInside);
    const rel = path.relative(root, path.resolve(lay.userDir));
    if (rel !== '' && (rel.startsWith('..') || path.isAbsolute(rel))) {
      return { action: 'refused', file: lay.configFile, restored: null, removed: false, dryRun, warnings: [`拒绝写入：目标不在允许范围 ${root} 内`] };
    }
  }
  const state = readState(lay);
  const r = readJson(lay.configFile);
  if (!existsFile(lay.configFile)) return { action: 'not-installed', file: lay.configFile, restored: null, removed: false, dryRun, warnings };
  if (r.error) return { action: 'refused', file: lay.configFile, restored: null, removed: false, dryRun, warnings: [`mcp.json 解析失败，不动它：${r.error.message}`] };

  const servers = r.data.mcpServers ?? {};
  const stateUnusable = !state || !Object.prototype.hasOwnProperty.call(state, 'preExisted');
  const original = state?.preExisted === true && state.originalFile && existsFile(state.originalFile) ? state.originalFile : null;
  const backups = listBackups(lay).map((f) => path.join(path.dirname(lay.configFile), f));
  const foreignOnly = !state?.serverName && Boolean(servers[serverName]);
  if (foreignOnly) {
    return { action: 'conflict', file: lay.configFile, restored: null, removed: false, dryRun, warnings: [`文件里有名为 ${serverName} 的服务但没有本套件的状态记录：不删别人的配置`] };
  }

  if (dryRun) return { action: original ? 'would-restore-original' : 'would-remove-key', file: lay.configFile, restored: original, removed: !original, dryRun, warnings };

  try {
    if (original) {
      fs.copyFileSync(original, lay.configFile);
    } else {
      const next = { ...r.data, mcpServers: { ...servers } };
      delete next.mcpServers[serverName];
      if (Object.keys(next.mcpServers).length === 0 && Object.keys(next).length === 1) {
        fs.rmSync(lay.configFile, { force: true });
      } else {
        fs.writeFileSync(lay.configFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      }
    }
    if (original) fs.rmSync(original, { force: true });
    if (!stateUnusable) {
      for (const b of backups) fs.rmSync(b, { force: true });
    }
    fs.rmSync(lay.stateFile, { force: true });
    if (!stateUnusable) fs.rmSync(lay.stateDir, { recursive: true, force: true });
  } catch (e) {
    return { action: 'failed', file: lay.configFile, restored: original, removed: false, dryRun, warnings: [...warnings, `回滚失败：${e.message}`] };
  }

  return { action: original ? 'restored-original' : 'removed-key', file: lay.configFile, restored: original, removed: !original, dryRun, warnings };
}
