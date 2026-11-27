#!/usr/bin/env node
/**
 * 隐私扫描（发布硬闸）。
 *
 * 这类套件天生要读宿主配置——那里有真实绝对路径、机器名，有时还有 token。
 * 所以扫描器规则比一般项目更严：**任何盘符绝对路径都算违规**，
 * 文档里要举例就用占位符（<TOOLS_DIR>、%USERPROFILE%、X:\path\to）。
 *
 * 规则不硬编码任何具体用户名或目录名：本机痕迹由运行时探测得到。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, log, head, ok, bad, warn, info } from '../lib/cli.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (['node_modules', '.git', 'dist'].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push({ kind: 'dir', name: e.name, path: full });
      walk(full, out);
    } else if (e.isFile()) {
      out.push({ kind: 'file', name: e.name, path: full });
    }
  }
  return out;
}

const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml', '.txt', '.toml']);
const BAD_FILE_EXT = new Set(['.db', '.sqlite', '.sqlite3', '.log', '.bak', '.pem', '.key', '.pfx', '.p12', '.png', '.jpg', '.jpeg', '.zip', '.vsix', '.tar', '.gz']);
const BAD_NAME_PATTERNS = [
  /^cordis\.patch\.yml/,       // 别人的 DSH 配置不能进包
  /mcp\.json\.local$/,
  /\.state\.json$/,
  /^state\.json$/,
  /^\.env/,
  /credential/i,
  /token/i,
  /secret/i,
];

const PATTERNS = [
  // 绝对盘符路径：要求盘符前不是单词字符，避免误伤代码里的正则片段
  // （例如 insert 后接反斜杠 s、或 flags 里的 gm 这类被拼出来的假路径）
  { id: 'abs-win-path', re: /(?<![\w:\\])[A-Za-z]:[\\/][A-Za-z0-9_一-鿿.$%-][A-Za-z0-9_一-鿿.$\\/()~%-]*/g, desc: '绝对盘符路径' },
  { id: 'user-dir', re: /[\\/](?:Users|home)[\\/][^\s"'<>|\\/]{2,}[\\/]/g, desc: '用户目录路径' },
  { id: 'ipv4', re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, desc: 'IPv4 地址' },
  { id: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, desc: '私钥块' },
  { id: 'bearer', re: /Bearer\s+[A-Za-z0-9._-]{20,}/g, desc: 'Bearer 令牌' },
  { id: 'api-key', re: /\b(?:sk|tp|ak|ghp|xoxb)[-_][A-Za-z0-9_-]{16,}\b/g, desc: '疑似 API Key' },
  { id: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/g, desc: 'AWS Access Key' },
];
const IP_EXEMPT = new Set(['127.0.0.1', '0.0.0.0', '255.255.255.255']);

/** 文档/注释里允许出现的占位写法。 */
const PLACEHOLDER_OK = [
  /<[^>]+>/,
  /%USERPROFILE%/,
  /\$HOME/,
  /~[\\/]/,
  /\bX:[\\/]/,
  /[A-Za-z]:[\\/]path[\\/]/,
];

function pathAllowed(value) {
  return PLACEHOLDER_OK.some((re) => re.test(value));
}

function scanText(text, extraDeny) {
  const hits = [];
  for (const p of PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags);
    let m;
    while ((m = re.exec(text)) !== null) {
      const v = m[0];
      if (p.id === 'ipv4' && IP_EXEMPT.has(v)) continue;
      if ((p.id === 'abs-win-path' || p.id === 'user-dir') && pathAllowed(v)) continue;
      if (p.exempt && p.exempt.test(v)) continue;
      hits.push({ id: p.id, desc: p.desc, sample: v.slice(0, 80) });
      if (hits.length > 40) return hits;
    }
  }
  for (const d of extraDeny) {
    if (d && text.includes(d)) hits.push({ id: 'custom-deny', desc: '自定义黑名单', sample: d.slice(0, 40) });
  }
  return hits;
}

export function scrub(pkgDir = PKG_DIR, extraDeny = []) {
  const issues = [];
  const entries = walk(pkgDir);
  const home = os.homedir();

  for (const e of entries) {
    const rel = path.relative(pkgDir, e.path);
    if (e.kind === 'dir') continue;

    const ext = path.extname(e.name).toLowerCase();
    if (BAD_FILE_EXT.has(ext)) issues.push({ level: 'FAIL', id: 'file-ext', rel, note: `不应分发的文件类型：${ext}` });
    for (const re of BAD_NAME_PATTERNS) {
      if (re.test(e.name)) issues.push({ level: 'FAIL', id: 'file-name', rel, note: `不应分发的文件名：${e.name}` });
    }

    if (!TEXT_EXT.has(ext)) continue;
    let text = '';
    try {
      text = fs.readFileSync(e.path, 'utf8');
    } catch {
      continue;
    }
    for (const h of scanText(text, extraDeny)) issues.push({ level: 'FAIL', id: h.id, rel, note: `${h.desc}：${h.sample}` });
    if (home && home.length > 3 && text.includes(home)) issues.push({ level: 'FAIL', id: 'home-dir', rel, note: '出现了当前用户的家目录绝对路径' });
    const user = os.userInfo().username;
    if (user && user.length > 2 && new RegExp(`(^|[\\\\/"' \\]])${user}([\\\\/"' \\[]|$)`, 'i').test(text)) {
      issues.push({ level: 'FAIL', id: 'username', rel, note: '出现了当前用户名' });
    }
  }

  const fail = issues.filter((i) => i.level === 'FAIL');
  return { ok: fail.length === 0, issues, failCount: fail.length, warnCount: issues.length - fail.length };
}

function main() {
  const args = parseArgs();
  head('隐私扫描');
  const extraDeny = [];
  if (args['deny-file']) {
    try {
      for (const line of fs.readFileSync(String(args['deny-file']), 'utf8').split(/\r?\n/)) {
        const t = line.trim();
        if (t && !t.startsWith('#')) extraDeny.push(t);
      }
    } catch (e) {
      bad(`读取 --deny-file 失败：${e.message}`);
      return 1;
    }
    info(`自定义黑名单 ${extraDeny.length} 条`);
  }
  const r = scrub(PKG_DIR, extraDeny);
  for (const i of r.issues) bad(`${i.rel} — ${i.note}`);
  if (r.ok) {
    ok('隐私扫描通过：包内没有任何绝对路径、用户名、IP、凭据样式串或不该分发的文件');
    return 0;
  }
  bad(`发现 ${r.failCount} 处必须处理的问题`);
  return 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(main());
}
