import { expect } from 'chai';
import {
  buildDownloadCommand,
  buildRunCommand,
  compareTags,
  needsTagStep,
  parseTag,
} from './download-command.js';

const REPO = 'tkottke90/amazing-hashbrown';

describe('download-command', () => {
  it(`parses vX.Y.Z tags and rejects anything else [unit]`, () => {
    expect(parseTag('v1.10.3')).to.deep.equal([1, 10, 3]);
    expect(parseTag('v1.10.3-rc.1')).to.equal(null);
  });

  it(`compares tags numerically so v1.10.0 is newer than v1.9.0 [unit]`, () => {
    expect(compareTags('v1.10.0', 'v1.9.0')).to.be.greaterThan(0);
    expect(compareTags('v1.2.3', 'v1.2.3')).to.equal(0);
  });

  it(`treats every release as pre-fix while firstCleanTag is unset [unit]`, () => {
    expect(needsTagStep('v9.9.9', undefined)).to.equal(true);
  });

  it(`stops adding the tag step at firstCleanTag [unit]`, () => {
    expect(needsTagStep('v1.12.0', 'v1.13.0')).to.equal(true);
    expect(needsTagStep('v1.13.0', 'v1.13.0')).to.equal(false);
    expect(needsTagStep('v1.14.0', 'v1.13.0')).to.equal(false);
  });

  it(`streams the tarball into docker load for clean releases [unit]`, () => {
    expect(buildDownloadCommand(REPO, 'v1.13.0', { firstCleanTag: 'v1.13.0' })).to.equal(
      `curl -fL https://github.com/${REPO}/releases/download/v1.13.0/amazing-hashbrown.tar | docker load`,
    );
  });

  it(`appends a docker tag step for pre-fix releases so the image name matches [unit]`, () => {
    const cmd = buildDownloadCommand(REPO, 'v1.12.0', { firstCleanTag: 'v1.13.0' });
    expect(cmd).to.contain(
      '| docker load && docker tag docker.artifacts.tdkottke.com/amazing-hashbrown:v1.12.0 amazing-hashbrown:v1.12.0',
    );
  });

  it(`run command uses the clean image name, port 3000 and the config bind mount [unit]`, () => {
    const cmd = buildRunCommand('v1.13.0');
    expect(cmd).to.contain('amazing-hashbrown:v1.13.0');
    expect(cmd).to.contain('-p 3000:3000');
    expect(cmd).to.contain('-e host=0.0.0.0');
    expect(cmd).to.contain(':/app/config');
    expect(cmd).to.contain('chown -R 1001:1001');
  });
});
