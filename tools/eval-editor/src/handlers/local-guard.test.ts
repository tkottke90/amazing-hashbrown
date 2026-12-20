import { expect } from 'chai';
import { checkLocalRequest } from './local-guard.js';
import { TestTypes } from '../test-support/tags.js';

const base = { method: 'GET', host: 'localhost:4310', origin: undefined, port: 4310 };

describe('checkLocalRequest', () => {
  for (const host of ['localhost:4310', '127.0.0.1:4310', '[::1]:4310']) {
    it(`allows the loopback host ${host} ${TestTypes.UNIT}`, () => {
      expect(checkLocalRequest({ ...base, host }).ok).to.equal(true);
    });
  }

  it(`rejects a foreign Host header, which is how DNS rebinding reaches a local server ${TestTypes.UNIT}`, () => {
    expect(checkLocalRequest({ ...base, host: 'evil.example:4310' }).ok).to.equal(false);
  });

  it(`rejects a loopback host on the wrong port ${TestTypes.UNIT}`, () => {
    expect(checkLocalRequest({ ...base, host: 'localhost:9999' }).ok).to.equal(false);
  });

  it(`rejects a missing Host header ${TestTypes.UNIT}`, () => {
    expect(checkLocalRequest({ ...base, host: undefined }).ok).to.equal(false);
  });

  it(`allows a POST from the tool's own pages ${TestTypes.UNIT}`, () => {
    expect(
      checkLocalRequest({ ...base, method: 'POST', origin: 'http://localhost:4310' }).ok,
    ).to.equal(true);
  });

  it(`rejects a cross-site POST, so another web page cannot write evals ${TestTypes.UNIT}`, () => {
    expect(
      checkLocalRequest({ ...base, method: 'POST', origin: 'https://evil.example' }).ok,
    ).to.equal(false);
  });

  it(`rejects a POST whose Origin is a different local port ${TestTypes.UNIT}`, () => {
    expect(
      checkLocalRequest({ ...base, method: 'POST', origin: 'http://localhost:3000' }).ok,
    ).to.equal(false);
  });

  it(`allows a POST with no Origin header, as from curl or a form without one ${TestTypes.UNIT}`, () => {
    expect(checkLocalRequest({ ...base, method: 'POST' }).ok).to.equal(true);
  });

  it(`does not check Origin on a GET ${TestTypes.UNIT}`, () => {
    expect(checkLocalRequest({ ...base, origin: 'https://evil.example' }).ok).to.equal(true);
  });
});
