import { expect } from 'chai';
import type { TestInfo } from '@playwright/test';
import { buildSuiteTitle, isRecordingVideo, parseTestMarker, toTagArray } from './helpers.js';
import type { TestSuite } from './index.js';

enum TestTypes {
  UNIT = '[unit]',
}

const suiteWith = (recordVideo?: boolean) => ({ recordVideo }) as TestSuite;
const infoWithVideo = (video: unknown) => ({ project: { use: { video } } }) as unknown as TestInfo;

describe('parseTestMarker', () => {
  it(`uses the default message when the marker is true ${TestTypes.UNIT}`, () => {
    expect(parseTestMarker(true, 'slow')).to.deep.equal([true, 'Test marked as slow']);
  });

  it(`does not mark the test when the marker is false ${TestTypes.UNIT}`, () => {
    expect(parseTestMarker(false, 'skip')[0]).to.equal(false);
  });

  it(`marks the test and keeps the message when the marker is a string ${TestTypes.UNIT}`, () => {
    expect(parseTestMarker('too slow', 'slow')).to.deep.equal([true, 'too slow']);
  });

  it(`evaluates function markers before interpreting them ${TestTypes.UNIT}`, () => {
    expect(parseTestMarker(() => true, 'fixme')).to.deep.equal([true, 'Test marked as fixme']);
    expect(parseTestMarker(() => 'why', 'fail')).to.deep.equal([true, 'why']);
  });
});

describe('toTagArray', () => {
  it(`returns an empty array when there is no tag ${TestTypes.UNIT}`, () => {
    expect(toTagArray(undefined)).to.deep.equal([]);
  });

  it(`keeps a single string tag whole instead of splitting characters ${TestTypes.UNIT}`, () => {
    expect(toTagArray('@smoke')).to.deep.equal(['@smoke']);
  });

  it(`passes an array of tags through ${TestTypes.UNIT}`, () => {
    expect(toTagArray(['@a', '@b'])).to.deep.equal(['@a', '@b']);
  });
});

describe('isRecordingVideo', () => {
  it(`prefers an explicit suite.recordVideo=true over the project config ${TestTypes.UNIT}`, () => {
    expect(isRecordingVideo(suiteWith(true), infoWithVideo('off'))).to.equal(true);
  });

  it(`prefers an explicit suite.recordVideo=false over the project config ${TestTypes.UNIT}`, () => {
    expect(isRecordingVideo(suiteWith(false), infoWithVideo('on'))).to.equal(false);
  });

  it(`falls back to a string project video mode ${TestTypes.UNIT}`, () => {
    expect(isRecordingVideo(suiteWith(), infoWithVideo('retain-on-failure'))).to.equal(true);
  });

  it(`falls back to an object project video mode ${TestTypes.UNIT}`, () => {
    expect(isRecordingVideo(suiteWith(), infoWithVideo({ mode: 'on' }))).to.equal(true);
  });

  it(`reports not recording when the project mode is off or unset ${TestTypes.UNIT}`, () => {
    expect(isRecordingVideo(suiteWith(), infoWithVideo('off'))).to.equal(false);
    expect(isRecordingVideo(suiteWith(), infoWithVideo(undefined))).to.equal(false);
  });
});

describe('buildSuiteTitle', () => {
  it(`formats the id and name when the suite has no tags ${TestTypes.UNIT}`, () => {
    expect(buildSuiteTitle({ id: 1, name: 'Upload' })).to.equal('[1] Upload');
  });

  it(`appends tags so CLI --grep filtering can match them ${TestTypes.UNIT}`, () => {
    expect(buildSuiteTitle({ id: 2, name: 'Chat', tag: ['@llm', '@local'] })).to.equal(
      '[2] Chat @llm @local',
    );
  });
});
