import { expect } from 'chai';
import type { Page, TestInfo } from '@playwright/test';
import { pauseForVideo, type TestSuite } from './index.js';

enum TestTypes {
  UNIT = '[unit]',
}

function fakePage() {
  const waits: number[] = [];
  const page = { waitForTimeout: async (ms: number) => void waits.push(ms) } as unknown as Page;
  return { page, waits };
}

const info = { project: { use: { video: 'off' } } } as unknown as TestInfo;

describe('pauseForVideo', () => {
  it(`waits 3 seconds when the suite is recording video ${TestTypes.UNIT}`, async () => {
    const { page, waits } = fakePage();
    await pauseForVideo(page, { recordVideo: true } as TestSuite, info);
    expect(waits).to.deep.equal([3000]);
  });

  it(`does not wait when the suite is not recording, so tests aren't slowed ${TestTypes.UNIT}`, async () => {
    const { page, waits } = fakePage();
    await pauseForVideo(page, { recordVideo: false } as TestSuite, info);
    expect(waits).to.deep.equal([]);
  });
});
