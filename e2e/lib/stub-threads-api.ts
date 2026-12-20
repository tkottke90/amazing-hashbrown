import { createServer } from 'node:http';

// A tiny stand-in for the harness threads API (GET /api/v1/threads?type=all and GET
// /api/v1/threads/:id), for the eval editor's import e2e. Shapes follow the harness API as of
// commit 3539761. The canned threads include a retried error reply and a credential-like string
// so the e2e can check redaction. Never talks to a real server.

const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';

const threads = [
  {
    summary: {
      id: 'aaaaaaaa-1111',
      title: 'Save standup notes',
      updatedAt: '2026-12-17T10:00:00.000Z',
      provider: 'ollama',
      model: 'gpt-oss:20b',
    },
    messages: [
      {
        id: 'u1',
        kind: 'user',
        seq: 1,
        content: 'Save these notes to my work wiki as standup-2026-12-17.',
      },
      {
        id: 'a1',
        kind: 'assistant',
        seq: 2,
        status: 'error',
        superseded: true,
        model: 'gpt-oss:20b',
        content: '',
      },
      {
        id: 'a2',
        kind: 'assistant',
        seq: 3,
        status: 'done',
        retryOf: 'a1',
        model: 'gpt-oss:20b',
        content: 'Saved the page.',
      },
      {
        id: 'c1',
        kind: 'tool_call',
        seq: 4,
        toolName: 'wiki_create_page',
        inputs: { wiki: 'work', title: 'standup-2026-12-17' },
        outputs: { ok: true },
      },
    ],
  },
  {
    summary: {
      id: 'bbbbbbbb-2222',
      title: 'Deploy with a token',
      updatedAt: '2026-12-18T10:00:00.000Z',
      provider: 'ollama',
      model: 'glm-5',
    },
    messages: [
      { id: 'u1', kind: 'user', seq: 1, content: `Deploy using my token ${SECRET} please.` },
      {
        id: 'a1',
        kind: 'assistant',
        seq: 2,
        status: 'done',
        model: 'glm-5',
        content: 'Deploying.',
      },
      {
        id: 'c1',
        kind: 'tool_call',
        seq: 3,
        toolName: 'run_deploy',
        inputs: { env: 'prod' },
        outputs: 'started',
      },
    ],
  },
  {
    summary: {
      id: 'cccccccc-3333',
      title: 'Favorite color',
      updatedAt: '2026-12-19T10:00:00.000Z',
      provider: 'ollama',
      model: 'glm-5',
    },
    messages: [
      { id: 'u1', kind: 'user', seq: 1, content: 'What is my favorite color?' },
      { id: 'a1', kind: 'assistant', seq: 2, status: 'done', model: 'glm-5', content: 'Teal.' },
    ],
  },
];

const port = Number(process.env['STUB_THREADS_PORT'] ?? 4312);

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://stub');
  res.setHeader('content-type', 'application/json');
  if (url.pathname === '/api/v1/threads') {
    res.end(JSON.stringify(threads.map((t) => t.summary)));
    return;
  }
  const match = /^\/api\/v1\/threads\/([^/]+)$/.exec(url.pathname);
  const thread = match && threads.find((t) => t.summary.id === match[1]);
  if (thread) {
    res.end(JSON.stringify({ ...thread.summary, messages: thread.messages }));
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: 'not found' }));
}).listen(port, '127.0.0.1', () => {
  console.log(`Stub threads API on http://127.0.0.1:${port}`);
});
