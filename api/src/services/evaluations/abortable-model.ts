// A model whose every call also honours `signal`.
//
// lib/evaluations' runner gives each model call its own AbortController, so the
// Trial's timeout and the user's Stop would otherwise only reject the wrapper
// promise while the HTTP request kept generating. A single-request server such
// as Lemonade then queues the next call behind that orphan and times out too.
// Wrapping the model here injects the Trial signal into the call options, so
// an abort really cancels the request.

// Methods that return another model-like runnable which must keep the signal.
const DERIVING = new Set(['bindTools', 'withStructuredOutput', 'withConfig', 'withRetry', 'bind']);
// Methods that take call options as their second argument.
const CALLING = new Set(['invoke', 'stream', 'streamEvents']);

// AbortSignal.any is not in this project's Node typings, so combine by hand.
function combine(a: AbortSignal | undefined, b: AbortSignal): AbortSignal {
  if (!a || a === b) return b;
  const controller = new AbortController();
  for (const s of [a, b]) {
    if (s.aborted) {
      controller.abort(s.reason);
      break;
    }
    s.addEventListener('abort', () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}

function withOptions(options: unknown, signal: AbortSignal): Record<string, unknown> {
  const existing = (options ?? {}) as { signal?: AbortSignal };
  return { ...existing, signal: combine(existing.signal, signal) };
}

export function withSignal<T extends object>(model: T, signal: AbortSignal): T {
  return new Proxy(model, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== 'function' || typeof prop !== 'string') return value;
      const fn = value as (...args: unknown[]) => unknown;
      if (CALLING.has(prop)) {
        return (input: unknown, options?: unknown, ...rest: unknown[]) =>
          fn.call(target, input, withOptions(options, signal), ...rest);
      }
      if (prop === 'batch') {
        return (inputs: unknown, options?: unknown, ...rest: unknown[]) => {
          const merged = Array.isArray(options)
            ? options.map((o) => withOptions(o, signal))
            : withOptions(options, signal);
          return fn.call(target, inputs, merged, ...rest);
        };
      }
      if (DERIVING.has(prop)) {
        return (...args: unknown[]) => {
          const derived = fn.apply(target, args);
          return derived && typeof derived === 'object' ? withSignal(derived, signal) : derived;
        };
      }
      return fn.bind(target);
    },
  });
}
