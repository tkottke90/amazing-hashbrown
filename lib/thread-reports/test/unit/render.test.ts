import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { TraceWithSpans } from '@tkottke90/observability';
import { renderThreadReportHtml } from '../../src/render.js';
import type { ThreadReportData } from '../../src/types.js';

function fixture(): ThreadReportData {
  return {
    threadId: 'thread-abc-123',
    generatedAt: '2026-07-18T12:00:00.000Z',
    thread: {
      id: 'thread-abc-123',
      title: 'Minecraft chat',
      createdAt: '2026-07-18T10:00:00.000Z',
      updatedAt: '2026-07-18T10:05:00.000Z',
      forkedFromThreadId: null,
      forkedFromSeq: null,
      messages: [
        {
          id: 'u1',
          threadId: 'thread-abc-123',
          seq: 1,
          kind: 'user',
          status: null,
          retryOf: null,
          checkpointId: null,
          payload: { content: 'I like **Minecraft**', sentAt: '2026-07-18T10:00:00.000Z' },
          createdAt: '2026-07-18T10:00:00.000Z',
          updatedAt: '2026-07-18T10:00:00.000Z',
        },
        {
          id: 'a1',
          threadId: 'thread-abc-123',
          seq: 2,
          kind: 'assistant',
          status: 'done',
          retryOf: null,
          checkpointId: null,
          payload: { content: 'Cool, noted!', sentAt: '2026-07-18T10:00:01.000Z' },
          createdAt: '2026-07-18T10:00:01.000Z',
          updatedAt: '2026-07-18T10:00:01.000Z',
        },
      ],
    },
    stats: {
      turnCount: 1,
      toolCallCount: 0,
      mostPopularTool: null,
      failureCount: 0,
      wikiWriteCount: 1,
      toolCallCounts: {},
      toolFailureCounts: {},
      otherFailures: {},
      toolInterruptCounts: {},
    },
    timeline: [
      {
        kind: 'wiki_update',
        seq: 3,
        pageTitle: 'Minecraft',
        pageKind: 'entity',
        wikiName: 'user',
        at: '2026-07-18T10:00:02.000Z',
      },
    ],
  };
}

describe('render/renderThreadReportHtml', () => {
  it('produces a well-formed, self-contained HTML document with the expected content', async () => {
    const html = await renderThreadReportHtml(fixture());

    expect(html).to.include('<!DOCTYPE html>');
    expect(html).to.include('<style>'); // inline CSS, no external stylesheet link
    expect(html).to.not.include('<link');
    expect(html).to.not.include('http://');
    expect(html).to.not.include('https://');

    expect(html).to.include('thread-abc-123');
    expect(html).to.include('Minecraft chat');
    // The markdown filter should have converted **Minecraft** to real <strong> markup.
    expect(html).to.include('<strong>Minecraft</strong>');
    expect(html).to.include('Cool, noted!');
    // The timeline's wiki_update marker.
    expect(html).to.include('Wrote/updated');
    expect(html).to.include('<code>user</code> wiki');
  });

  function traceFixture(
    systemPrompt: string | null,
    overrides: {
      error?: string | null;
      tools?: string[] | null;
      spans?: TraceWithSpans['spans'];
    } = {},
  ): ThreadReportData {
    const data = fixture();
    data.timeline = [
      {
        kind: 'trace',
        trace: {
          traceId: 'trace-1',
          threadId: 'thread-abc-123',
          taskId: null,
          provider: 'local',
          model: 'llama3.2',
          source: 'chat',
          startedAt: '2026-07-18T10:00:00.000Z',
          endedAt: '2026-07-18T10:00:01.000Z',
          totalTokens: 60,
          totalCostEstimate: null,
          systemPrompt,
          tools: overrides.tools ?? null,
          error: overrides.error ?? null,
          spans: overrides.spans ?? [],
        },
      },
      ...data.timeline,
    ];
    return data;
  }

  it('renders a System Prompt block when trace.systemPrompt is set', async () => {
    const html = await renderThreadReportHtml(traceFixture('You have no built-in memory.'));
    expect(html).to.include('System Prompt');
    expect(html).to.include('You have no built-in memory.');
  });

  it('omits the System Prompt block when trace.systemPrompt is null', async () => {
    const html = await renderThreadReportHtml(traceFixture(null));
    expect(html).to.not.include('System Prompt');
  });

  // Issue #207: the System Prompt span doubles as the answer to "which tools
  // did the model actually have on this turn?" — so the three tool states
  // (list, empty, not captured) must be told apart at a glance.
  describe('tool availability', () => {
    function chips(html: string): string[] {
      return [...html.matchAll(/<span class="tool-chip">([^<]*)<\/span>/g)].map((m) => m[1]);
    }

    it('renders one chip per tool, sorted, with the tool count [unit]', async () => {
      const html = await renderThreadReportHtml(
        traceFixture('prompt', { tools: ['web_fetch', 'ask_user', 'wiki_search'] }),
      );
      expect(chips(html), 'chips should be sorted so turns are easy to compare').to.deep.equal([
        'ask_user',
        'web_fetch',
        'wiki_search',
      ]);
      expect(html).to.include('3 tools');
    });

    it('flags a captured turn with no tools bound as a warning [unit]', async () => {
      const html = await renderThreadReportHtml(traceFixture('prompt', { tools: [] }));
      expect(html).to.include('<span class="step-badge step-badge-warn">0 tools</span>');
      expect(chips(html)).to.have.length(0);
    });

    it('marks an uncaptured trace as "tools not captured", never as zero tools [unit]', async () => {
      const html = await renderThreadReportHtml(traceFixture('prompt', { tools: null }));
      expect(html).to.include('tools not captured');
      expect(html).to.not.include('0 tools');
    });

    it('still renders the System Prompt block when tools were captured but the prompt is null [unit]', async () => {
      const html = await renderThreadReportHtml(traceFixture(null, { tools: ['wiki_search'] }));
      expect(html).to.include('System Prompt');
      expect(chips(html)).to.deep.equal(['wiki_search']);
    });

    it('escapes tool names rather than rendering them as markup [unit]', async () => {
      const html = await renderThreadReportHtml(
        traceFixture('prompt', { tools: ['<img src=x onerror=alert(1)>'] }),
      );
      expect(html).to.not.include('<img src=x');
    });
  });

  it('renders a trace-level failure banner when trace.error is set', async () => {
    const html = await renderThreadReportHtml(
      traceFixture(null, { error: 'Context size has been exceeded' }),
    );
    expect(html).to.include('Turn failed:');
    expect(html).to.include('Context size has been exceeded');
  });

  it('omits the trace-level failure banner when trace.error is null', async () => {
    const html = await renderThreadReportHtml(traceFixture(null));
    expect(html).to.not.include('Turn failed:');
  });

  it('renders a paused badge for an Interrupted Span, and no error message text [unit]', async () => {
    const html = await renderThreadReportHtml(
      traceFixture(null, {
        spans: [
          {
            spanId: 'span-1',
            traceId: 'trace-1',
            parentSpanId: null,
            type: 'tool-call',
            name: 'ask_user',
            startedAt: '2026-07-18T10:00:00.000Z',
            endedAt: '2026-07-18T10:00:01.000Z',
            latencyMs: 1000,
            inputTokens: null,
            outputTokens: null,
            outputPreview: null,
            inputPreview: '{"question":"Deploy now?"}',
            error: null,
            interrupted: true,
          },
        ],
      }),
    );
    expect(html).to.include('paused');
    expect(html).to.include('Deploy now?');
  });

  it('does not render the paused badge for a genuinely errored (non-interrupted) span [unit]', async () => {
    const html = await renderThreadReportHtml(
      traceFixture(null, {
        spans: [
          {
            spanId: 'span-1',
            traceId: 'trace-1',
            parentSpanId: null,
            type: 'tool-call',
            name: 'fetch_url',
            startedAt: '2026-07-18T10:00:00.000Z',
            endedAt: '2026-07-18T10:00:01.000Z',
            latencyMs: 1000,
            inputTokens: null,
            outputTokens: null,
            outputPreview: null,
            inputPreview: null,
            error: 'fetch failed: ETIMEDOUT',
            interrupted: false,
          },
        ],
      }),
    );
    expect(html).to.include('fetch failed: ETIMEDOUT');
    expect(html).to.not.include('paused');
  });

  function assistantErrorFixture(payloadError?: string): ThreadReportData {
    const data = fixture();
    data.thread.messages.push({
      id: 'a2',
      threadId: 'thread-abc-123',
      seq: 3,
      kind: 'assistant',
      status: 'error',
      retryOf: null,
      checkpointId: null,
      payload: {
        content: '',
        sentAt: '2026-07-18T10:00:02.000Z',
        ...(payloadError ? { error: payloadError } : {}),
      },
      createdAt: '2026-07-18T10:00:02.000Z',
      updatedAt: '2026-07-18T10:00:02.000Z',
    });
    return data;
  }

  it('shows the real error detail on a failed assistant message when payload.error is set', async () => {
    const html = await renderThreadReportHtml(
      assistantErrorFixture('Context size has been exceeded'),
    );
    expect(html).to.include('Something went wrong: Context size has been exceeded');
  });

  it('falls back to the bare generic message on a failed assistant message with no payload.error', async () => {
    const html = await renderThreadReportHtml(assistantErrorFixture());
    expect(html).to.include('Something went wrong.');
    expect(html).to.not.include('Something went wrong:');
  });

  // Failure Breakdown / Tool-Call Distribution (see GLOSSARY.md) — rendered
  // uncapped, in full, unlike the narrative builder's capped/truncated text.
  function statsFixture(overrides: Partial<ThreadReportData['stats']>): ThreadReportData {
    const data = fixture();
    data.stats = {
      ...data.stats,
      toolCallCounts: {},
      toolFailureCounts: {},
      otherFailures: {},
      toolInterruptCounts: {},
      ...overrides,
    };
    return data;
  }

  describe('Tool Calls section', () => {
    it('renders each tool with its call count, sorted descending by count [unit]', async () => {
      const html = await renderThreadReportHtml(
        statsFixture({
          toolCallCount: 3,
          toolCallCounts: { wiki_search: 1, ask_user: 2 },
        }),
      );
      expect(html).to.include('Tool Calls');
      const askUserIndex = html.indexOf('ask_user');
      const wikiSearchIndex = html.indexOf('wiki_search');
      expect(askUserIndex).to.be.greaterThan(-1);
      expect(wikiSearchIndex).to.be.greaterThan(-1);
      expect(askUserIndex, 'higher call count should render first').to.be.lessThan(wikiSearchIndex);
      expect(html).to.include('2 calls');
      expect(html).to.include('1 call');
    });

    it('annotates a tool with its failure count and full example message when it has failures [unit]', async () => {
      const html = await renderThreadReportHtml(
        statsFixture({
          toolCallCount: 23,
          toolCallCounts: { fetch_url: 23 },
          toolFailureCounts: { fetch_url: { count: 23, example: 'fetch failed: ETIMEDOUT' } },
        }),
      );
      expect(html).to.include('23 failed');
      expect(html).to.include('fetch failed: ETIMEDOUT');
    });

    it('annotates a tool with its paused count in the Tool Calls rollup, independently of a separate failure count [unit]', async () => {
      const html = await renderThreadReportHtml(
        statsFixture({
          toolCallCount: 3,
          toolCallCounts: { ask_user: 3 },
          toolFailureCounts: { ask_user: { count: 1, example: 'unexpected tool error' } },
          toolInterruptCounts: { ask_user: 2 },
        }),
      );
      expect(html).to.include('1 failed');
      expect(html).to.include('2 paused');
    });

    it('omits the Tool Calls section entirely when no tools were called [unit]', async () => {
      const html = await renderThreadReportHtml(statsFixture({ toolCallCount: 0 }));
      expect(html).to.not.include('Tool Calls');
    });
  });

  describe('Other Failures section', () => {
    it('renders the full, untruncated example message for each failure category [unit]', async () => {
      const longExample = `This turn produced more tool output than the configured context budget allows, even after truncating every tool result in it. ${'x'.repeat(200)}`;
      const html = await renderThreadReportHtml(
        statsFixture({
          failureCount: 1,
          otherFailures: { context_length: { count: 1, example: longExample } },
        }),
      );
      expect(html).to.include('Other Failures');
      expect(html).to.include('context_length');
      expect(html).to.include(longExample);
    });

    it('omits the Other Failures section entirely when nothing failed [unit]', async () => {
      const html = await renderThreadReportHtml(statsFixture({ failureCount: 0 }));
      expect(html).to.not.include('Other Failures');
    });
  });

  describe('Eval Export link', () => {
    const LINK = '/chat/thread-abc-123?exportEval=';

    it('links a finished assistant response to the export dialog by seq [unit]', async () => {
      const html = await renderThreadReportHtml(fixture());
      expect(html).to.include(`href="${LINK}2"`);
      expect(html).to.include('Export as eval case');
    });

    it('offers no export link for user messages [unit]', async () => {
      const html = await renderThreadReportHtml(fixture());
      expect(html).to.not.include(`${LINK}1"`);
    });

    it('offers no export link for an assistant response that errored [unit]', async () => {
      const data = fixture();
      data.thread!.messages[1]!.status = 'error';
      const html = await renderThreadReportHtml(data);
      expect(html).to.not.include(LINK);
    });
  });
});
