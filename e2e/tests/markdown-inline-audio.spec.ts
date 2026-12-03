import { test, expect, type Route, type Page } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 105,
  name: 'Markdown Inline Audio Rendering',
  description:
    'Verifies a raw <audio> element in Markdown source renders as a native player with controls in a chat bubble, that nothing is requested from its URL until the user plays it, and that autoplay is stripped',
  purpose:
    'Jest cannot exercise the real rehype-raw/rehype-sanitize pipeline through <Markdown> (the react-markdown mock ignores rehypePlugins/components), so this is the only automated coverage for inline audio end to end. The no-request-before-play and no-autoplay checks are the safety properties of ADR-0081: LLM-authored text must not be able to start playback or ping a URL just by being rendered',
  tags: ['@user-workflow', '@smoke'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Load a chat thread whose assistant message contains an <audio controls> element',
      expectedOutcome: 'A visible native audio player with controls renders in the message',
      test: () => {},
    },
    {
      tags: ['@user-workflow', '@smoke'],
      action: 'Load the same thread and wait without pressing play',
      expectedOutcome: 'No request is made to the audio URL',
      test: () => {},
    },
    {
      tags: ['@user-workflow', '@smoke'],
      action: 'Load a thread whose message has <audio autoplay> and a relative src',
      expectedOutcome: 'The player renders without autoplay, and a relative src is stripped',
      test: () => {},
    },
  ],
};

const AUDIO_URL = 'https://tts.example.test/voice.mp3';

const THREAD_ID = 'thread-inline-audio-test';

const mockThread = {
  id: THREAD_ID,
  title: 'Inline Audio Test',
  createdAt: '2026-11-19T10:00:00.000Z',
  updatedAt: '2026-11-19T10:01:00.000Z',
  forkedFromThreadId: null,
  forkedFromSeq: null,
  afterAgentState: { status: 'idle' },
  links: {
    self: `/api/v1/threads/${THREAD_ID}`,
    afterAgentStatus: `/api/v1/threads/${THREAD_ID}/after-agent-status`,
  },
};

async function mockChatApis(page: Page, messages: Array<Record<string, unknown>>): Promise<void> {
  await page.route('**/api/v1/threads**', async (route: Route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const match = url.pathname.match(/^\/api\/v1\/threads(?:\/([^/]+))?$/);

    if (!match) {
      await route.fallback();
      return;
    }

    const id = match[1];

    if (!id && method === 'GET') {
      await route.fulfill({ json: [mockThread] });
      return;
    }

    if (id === THREAD_ID && method === 'GET') {
      await route.fulfill({ json: { ...mockThread, messages } });
      return;
    }

    await route.fallback();
  });
}

function assistantMessage(content: string) {
  return [
    {
      kind: 'assistant',
      id: 'assistant-1',
      status: 'done',
      content,
      sentAt: '2026-11-19T10:00:30.000Z',
      seq: 1,
    },
  ];
}

test.describe('@user-workflow', { annotation: suiteAnnotations(suite) }, () => {
  test('renders a native audio player with controls in a chat bubble @user-workflow', async ({
    page,
  }, testInfo) => {
    await mockChatApis(
      page,
      assistantMessage(`Listen:\n\n<audio src="${AUDIO_URL}" controls></audio>`),
    );
    await page.goto(`/chat/${THREAD_ID}`);

    const audio = page.getByTestId('assistant-message').locator('audio');
    await pauseBeforeAction(page, testInfo);
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute('controls', '');
    await expect(audio).toHaveAttribute('src', AUDIO_URL);
  });

  test('makes no request to the audio URL until the user plays it @smoke @user-workflow', async ({
    page,
  }, testInfo) => {
    const audioRequests: string[] = [];
    await page.route(AUDIO_URL, async (route: Route) => {
      audioRequests.push(route.request().url());
      await route.abort();
    });
    await mockChatApis(
      page,
      assistantMessage(`<audio src="${AUDIO_URL}" preload="auto" controls></audio>`),
    );
    await page.goto(`/chat/${THREAD_ID}`);

    const audio = page.getByTestId('assistant-message').locator('audio');
    await pauseBeforeAction(page, testInfo);
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute('preload', 'none');
    // Give a (wrongly) preloading element time to fire its request.
    await page.waitForTimeout(500);
    expect(audioRequests).toEqual([]);
  });

  test('strips autoplay and a relative src @smoke @user-workflow', async ({ page }, testInfo) => {
    await mockChatApis(
      page,
      assistantMessage('<audio autoplay src="/api/v1/artifacts/abc" controls></audio>'),
    );
    await page.goto(`/chat/${THREAD_ID}`);

    const audio = page.getByTestId('assistant-message').locator('audio');
    await pauseBeforeAction(page, testInfo);
    await expect(audio).toBeVisible();
    await expect(audio).not.toHaveAttribute('autoplay', /.*/);
    await expect(audio).not.toHaveAttribute('src', /.*/);
  });
});
