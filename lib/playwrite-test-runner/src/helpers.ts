import type { TestInfo } from '@playwright/test';
import type { BaseTestProps, TestMarker, TestSuite } from './index.js';

/**
 * Processes a "Marker" which allows the test author to mark an individual step or entire suite as slow, skipped, failed, or fixme. The marker can be a boolean or a string.
 * If it is a boolean, then the test will be marked as such with a default message.
 * If it is a string, then the test will be marked as such with the provided message.
 * @param marker The marker to process when true or a non-empty string, it will mark the test as such.  When a string it will also mark the test with a provided message.
 * @param markerName The specific marker to process, when a boolean is provided this is used as the default message for the marker.
 * @returns A tuple of the marker boolean and the message to use for the marker.
 *
 * @example
 * // This will mark the test as slow with the default message "Test marked as slow"
 * test.slow(...parseTestMarker(step.slow || false, 'slow'));
 *
 * // This will mark the test as slow with the provided message "This test is slow because it takes a long time to complete"
 * test.slow(...parseTestMarker(step.slow || "This test is slow because it takes a long time to complete", 'slow'));
 */
export function parseTestMarker(
  marker: TestMarker,
  markerName: 'slow' | 'skip' | 'fail' | 'fixme',
): [boolean, string] {
  // Process function markers and turn them into the boolean | string variant.
  const _marker = typeof marker === 'function' ? marker() : marker;

  if (typeof _marker === 'boolean') {
    return [_marker, `Test marked as ${markerName}`];
  } else if (typeof _marker === 'string') {
    return [true, _marker];
  } else {
    return [false, ''];
  }
}

// TestDetails['tag'] (inherited by both TestSuite and TestStep) is
// `string | string[] | undefined` — spreading a bare string directly (as
// this file used to do in two places) iterates its individual characters
// instead of treating it as one tag. Normalizes either shape to an array.
export function toTagArray(tag: BaseTestProps['tag']): string[] {
  if (!tag) return [];
  return Array.isArray(tag) ? tag : [tag];
}

/**
 * Whether this suite's test will actually end up with video recorded.
 * `suite.recordVideo` is an explicit override we apply ourselves via
 * test.use(), so it's authoritative when set. When unset, fall back
 * to the project's own configured mode — testInfo.project.use is a static
 * snapshot of the config file, so this branch is only accurate when we
 * haven't overridden it with test.use() ourselves.
 */
export function isRecordingVideo(suite: TestSuite, testInfo: TestInfo): boolean {
  if (suite.recordVideo !== undefined) return suite.recordVideo;
  const video = testInfo.project.use.video;
  const mode = typeof video === 'string' ? video : video?.mode;
  return !!mode && mode !== 'off';
}

/**
 * Builds the registered Playwright test title: `[id] name @tag1 @tag2`.
 *
 * Suite tags must be embedded directly in the title — Playwright's
 * --grep/--grep-invert filter which tests actually run by matching against
 * the title collected at synchronous registration, before any test body
 * executes. Pushing suite.tag onto test.info().tags inside the running test
 * body is too late to affect CLI filtering — it only feeds the HTML report's
 * own tag display. Without this, a suite tagged e.g. @llm/@local still runs
 * under `--grep-invert "@llm|@local"`.
 */
export function buildSuiteTitle(suite: Pick<TestSuite, 'id' | 'name' | 'tag'>): string {
  const tags = toTagArray(suite.tag);
  const titleTags = tags.length > 0 ? ` ${tags.join(' ')}` : '';
  return `[${suite.id}] ${suite.name}${titleTags}`;
}
