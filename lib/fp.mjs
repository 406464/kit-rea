/**
 * 配置指纹：同一份 stdio 配置在任何脚本里都算出同一个短哈希。
 * 写进宿主配置的标记行里，卸载与自检据此认出「这一段是不是本套件写的」。
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */
import crypto from 'node:crypto';

export function configFingerprint(cfg) {
  const canonical = JSON.stringify({
    serverName: cfg.serverName ?? '',
    transport: cfg.transport ?? 'stdio',
    command: cfg.command ?? '',
    args: Array.isArray(cfg.args) ? cfg.args : [],
    env: cfg.env ?? {},
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 12);
}
