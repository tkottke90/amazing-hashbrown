import type { AnyProviderConfig, EvaluationsConfig } from '../../config/env.js';

// A private or loopback host means the model runs on the user's own network:
// cold loads there take minutes, so it gets the longer timeout (spec 6a).
function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '[::1]' || h.endsWith('.local')) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function isLocalProvider(config: AnyProviderConfig): boolean {
  if (config.type === 'anthropic' || config.type === 'azure-openai') return false;
  const baseUrl = 'baseUrl' in config ? config.baseUrl : undefined;
  // An Ollama provider with no base URL talks to the default local daemon.
  if (!baseUrl) return config.type === 'ollama';
  try {
    return isPrivateHost(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

export function timeoutFor(
  config: AnyProviderConfig,
  evaluations: Pick<EvaluationsConfig, 'hostedTimeoutMs' | 'localTimeoutMs'>,
): number {
  return isLocalProvider(config) ? evaluations.localTimeoutMs : evaluations.hostedTimeoutMs;
}
