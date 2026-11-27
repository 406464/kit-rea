/**
 * 宿主表：谁由上游自带 setup 负责，谁由本套件写，谁只能手工贴。
 *
 * 不臆造没验证过的注册路径：拿不准的一律标 manual，并把可粘贴配置交出去。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const UPSTREAM_CLIENTS = [
  'claude_code',
  'claude_desktop',
  'codex',
  'cursor',
  'gemini_cli',
  'windsurf',
  'devin',
  'opencode',
  'antigravity',
  'copilot_cli',
  'commandcode',
  'vscode',
  'grok_build',
  'omp',
  'grok_bot',
];

/**
 * @type {Array<{id:string,label:string,method:'upstream'|'own'|'manual',client?:string,note:string,detect:(home:string)=>boolean}>}
 */
export const HOSTS = [
  {
    id: 'dsh',
    label: 'DeepSeek Harness（Cordis）',
    method: 'own',
    note: '写 ~/.dsh/cordis.patch.yml 的 - insert: 列表，只加自己那一条，带标记与指纹。',
    detect: (home) => fs.existsSync(path.join(home, '.dsh')),
  },
  {
    id: 'trae',
    label: 'TRAE（用户级）',
    method: 'own',
    note: '写 <userData>/User/mcp.json（如 %APPDATA%\\Trae CN\\User\\mcp.json）。落点取自 TRAE 1.107.1 workbench bundle 里的 joinPath(userSettingsResource, \"..\", \"mcp.json\")。~/.trae-cn/mcps/ 是运行期产物，不是注册点，不往那里写。',
    detect: (home) => fs.existsSync(path.join(home, '.trae-cn')) || fs.existsSync(path.join(home, '.trae')),
  },
  {
    id: 'trae-project',
    label: 'TRAE（工作区级）',
    method: 'manual',
    note: '工作区级落在 <项目>/.trae/mcp.json，需要显式 --project 才写；默认不猜项目目录。',
    detect: () => false,
  },
  ...UPSTREAM_CLIENTS.map((c) => ({
    id: c,
    label: c,
    method: 'upstream',
    client: c,
    note: '由上游 rea-agents 自带的 setup --client 负责；本套件只做预览编排与前后对比。',
    detect: () => false,
  })),
  {
    id: 'generic',
    label: '任意支持 stdio 的 MCP 客户端',
    method: 'manual',
    note: '用 node scripts/snippet.mjs 生成 JSON，自己贴进宿主配置。',
    detect: () => false,
  },
];

export function findHostsPresent(home = os.homedir()) {
  return HOSTS.filter((h) => h.detect(home)).map((h) => h.id);
}

export function getHost(id) {
  return HOSTS.find((h) => h.id === id) ?? null;
}
