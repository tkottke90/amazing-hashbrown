// A failed API call. `message` is the API's `error` summary; `fieldErrors`
// (when the API sends them) are per-field messages, e.g. keyed "env.PATH" for
// one row of the shell_exec env editor, so forms can show them in place.
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fieldErrors?: Record<string, string[]>,
    // The API's machine-readable reason (e.g. 'confirmation_required') and the
    // whole error body, for callers that branch on it or need its extra fields.
    readonly code?: string,
    readonly body?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      fieldErrors?: Record<string, string[]>;
    } & Record<string, unknown>;
    throw new RequestError(
      body.error ?? `Request failed: ${res.status}`,
      res.status,
      body.fieldErrors,
      body.code,
      body,
    );
  }
  return res.json() as Promise<T>;
}
