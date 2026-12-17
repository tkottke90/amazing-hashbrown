import { request, RequestError } from '@/utils/fetch.utils';

function respond(status: number, body: unknown) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: status < 400,
    status,
    json: async () => body,
  }) as unknown as typeof fetch;
}

describe('request', () => {
  it('returns the parsed body on success', async () => {
    respond(200, { a: 1 });
    expect(await request('/x')).toEqual({ a: 1 });
  });

  it('carries the API error code and the whole body on a failure', async () => {
    respond(409, {
      error: 'needs confirmation',
      code: 'confirmation_required',
      estimate: { n: 1 },
    });
    const err = (await request('/x').catch((e: unknown) => e)) as RequestError;
    expect(err).toBeInstanceOf(RequestError);
    expect(err.status).toBe(409);
    expect(err.code).toBe('confirmation_required');
    expect(err.body?.estimate).toEqual({ n: 1 });
  });

  it('keeps field errors and falls back to a generic message with no body', async () => {
    respond(400, { error: 'bad', fieldErrors: { a: ['no'] } });
    expect(((await request('/x').catch((e: unknown) => e)) as RequestError).fieldErrors).toEqual({
      a: ['no'],
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('not json');
      },
    }) as unknown as typeof fetch;
    expect(((await request('/x').catch((e: unknown) => e)) as RequestError).message).toBe(
      'Request failed: 500',
    );
  });
});
