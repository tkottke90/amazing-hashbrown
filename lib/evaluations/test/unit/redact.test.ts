import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { redactValue } from '../../src/redact.js';

const GH = 'ghp_' + 'a'.repeat(36);
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcDEF123_-xyz';

describe('redactValue', () => {
  it('leaves clean text untouched and reports no redactions [unit]', () => {
    const { value, redactions } = redactValue('deploy the app to staging');
    assert.equal(value, 'deploy the app to staging');
    assert.deepEqual(redactions, []);
  });

  it('redacts a GitHub token inside free text [unit]', () => {
    const { value, redactions } = redactValue(`use ${GH} to push`);
    assert.equal(value, 'use [REDACTED:api-key] to push');
    assert.equal(redactions[0]?.kind, 'api-key');
  });

  it('redacts sk- and AWS access key prefixes [unit]', () => {
    const { value } = redactValue('sk-abcdefghijklmnopqrstuv and AKIAABCDEFGHIJKLMNOP');
    assert.equal(value, '[REDACTED:api-key] and [REDACTED:api-key]');
  });

  it('redacts a bearer authorization header value [unit]', () => {
    const { value } = redactValue('Authorization: Bearer abc123.def456-ghi');
    assert.ok(!value.includes('abc123'), 'bearer token must be removed');
    assert.ok((value as string).includes('[REDACTED:bearer]'));
  });

  it('redacts a JWT [unit]', () => {
    const { value } = redactValue(`token is ${JWT} ok`);
    assert.ok(!(value as string).includes('eyJhbGci'));
    assert.ok((value as string).includes('[REDACTED:jwt]'));
  });

  it('redacts a PEM private key block [unit]', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----';
    const { value } = redactValue(`key:\n${pem}\nend`);
    assert.ok(!(value as string).includes('MIIEvQ'));
    assert.ok((value as string).includes('[REDACTED:private-key]'));
  });

  it('redacts secret-named key=value pairs but keeps the key name [unit]', () => {
    const { value } = redactValue('password=hunter2 and api_key: "zzz999"');
    assert.ok(!(value as string).includes('hunter2'));
    assert.ok(!(value as string).includes('zzz999'));
    assert.ok((value as string).includes('password='));
  });

  it('redacts values under secret-looking object keys at any depth [unit]', () => {
    const { value, redactions } = redactValue({
      url: 'https://x.test',
      headers: { Authorization: 'Basic dXNlcjpwYXNz', accept: 'json' },
      nested: [{ clientSecret: 'shh' }],
    });
    assert.equal(value.headers.Authorization, '[REDACTED:secret-field]');
    assert.equal(value.headers.accept, 'json');
    assert.equal(value.nested[0].clientSecret, '[REDACTED:secret-field]');
    assert.equal(value.url, 'https://x.test');
    assert.ok(redactions.some((r) => r.path === 'headers.Authorization'));
  });

  it('never includes the secret itself in the redaction list [unit]', () => {
    const { redactions } = redactValue({ a: `x ${GH}`, token: 'supersecretvalue' });
    assert.ok(!JSON.stringify(redactions).includes('supersecretvalue'));
    assert.ok(!JSON.stringify(redactions).includes(GH));
  });

  it('does not mutate its input [unit]', () => {
    const input = { token: 'abc' };
    redactValue(input);
    assert.equal(input.token, 'abc');
  });

  it('passes non-string primitives through unchanged [unit]', () => {
    const { value } = redactValue({ n: 3, b: true, z: null });
    assert.deepEqual(value, { n: 3, b: true, z: null });
  });
});
