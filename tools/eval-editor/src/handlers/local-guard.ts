// The tool writes files and has no login, so it must only answer the developer's own browser:
// - a Host check blocks DNS rebinding (a web page re-pointing its own name at 127.0.0.1)
// - an Origin check on POST blocks cross-site form submissions from other pages
export interface LocalRequest {
  method: string;
  host: string | undefined;
  origin: string | undefined;
  port: number;
}
export type GuardResult = { ok: true } | { ok: false; reason: string };

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

export function checkLocalRequest(req: LocalRequest): GuardResult {
  const allowedHosts = LOOPBACK.map((h) => `${h}:${req.port}`);
  if (!req.host || !allowedHosts.includes(req.host.toLowerCase())) {
    return { ok: false, reason: 'Host not allowed: this tool only answers on localhost' };
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.origin) {
    let originHost = '';
    try {
      originHost = new URL(req.origin).host.toLowerCase();
    } catch {
      return { ok: false, reason: 'Invalid Origin header' };
    }
    if (!allowedHosts.includes(originHost))
      return { ok: false, reason: 'Cross-origin request rejected' };
  }
  return { ok: true };
}
