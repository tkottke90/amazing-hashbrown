/**
 * Runs wiki_delete_page inside a real graph (checkpointer, interrupt(),
 * resume), because the approval gate only exists there.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import Database from 'better-sqlite3';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { Command } from '@langchain/langgraph';
import { createAgent } from 'langchain';
import { AIMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import { createWikiRegistry, type WikiRegistry } from '@tkottke90/llm-wiki';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import type { ChatSSEEvent } from '@tkottke90/llm-common-types/chat';
import { WorkspaceStore } from '../../services/workspace-store.js';
import { ThreadStore } from '../../services/thread-store.js';
import { createWikiPage } from '../../services/wiki-write.js';
import { setActiveSseWriter, clearActiveSseWriter } from '../active-sse-writer.js';
import { makeWikiDeletePageTool } from './wiki-delete-page.tool.js';

const THREAD_ID = 'delete-thread';

interface Call {
  wikiId: string;
  path: string;
}

// Asks for every delete in its first turn, then just answers.
class DeletingModel extends BaseChatModel {
  constructor(private readonly calls: Call[]) {
    super({});
  }

  _llmType() {
    return 'deleting-fake';
  }

  bindTools() {
    return this;
  }

  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    const done = messages.some((m) => ToolMessage.isInstance(m));
    const message = new AIMessage({
      content: done ? 'done' : '',
      tool_calls: done
        ? []
        : this.calls.map((c, i) => ({
            id: `call-${i}`,
            name: 'wiki_delete_page',
            args: { ...c, reason: 'obsolete' },
          })),
    });
    return { generations: [{ message, text: done ? 'done' : '' }] };
  }
}

describe('agents/tools/wiki-delete-page', () => {
  let dir: string;
  let registry: WikiRegistry;
  let store: WorkspaceStore;
  let threadStore: ThreadStore;
  let db: InstanceType<typeof Database>;
  let events: ChatSSEEvent[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiki-delete-tool-test-'));
    const appDb = openDatabase(join(dir, 'app.db'));
    store = new WorkspaceStore(appDb);
    threadStore = new ThreadStore(appDb);
    threadStore.upsertThreadOnFirstMessage(THREAD_ID, 'test', 'chat');
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikiroot') });
    await registry.create({ id: 'lab', domain: 'lab', tags: [] });
    for (const title of ['Old NAS', 'Old Switch']) {
      await createWikiPage(
        { wikiId: 'lab', title, content: `${title}.`, section: 'entity', force: true },
        registry,
        undefined,
        store,
      );
    }
    db = new Database(join(dir, 'checkpoints.db'));
    events = [];
    setActiveSseWriter(THREAD_ID, (event) => events.push(event));
  });

  afterEach(() => {
    clearActiveSseWriter(THREAD_ID);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(calls: Call[]) {
    const agent = createAgent({
      model: new DeletingModel(calls),
      tools: [makeWikiDeletePageTool(registry, store, threadStore)],
      checkpointer: new SqliteSaver(db),
    });
    const config = { configurable: { thread_id: THREAD_ID } };
    await agent.invoke({ messages: [{ role: 'user', content: 'clean up' }] }, config);
    const interrupts = async () =>
      (await agent.graph.getState(config)).tasks.flatMap((t) => t.interrupts);
    const resume = (answer: string) => agent.invoke(new Command({ resume: answer }), config);
    const toolResults = async () =>
      ((await agent.graph.getState(config)).values.messages as BaseMessage[])
        .filter((m) => ToolMessage.isInstance(m))
        .map((m) => String(m.content));
    return { interrupts, resume, toolResults };
  }

  const pages = async () => (await (await registry.load('lab')).listPages()).map((p) => p.filename);

  const NAS = { wikiId: 'lab', path: 'entities/old-nas.md' };
  const SWITCH = { wikiId: 'lab', path: 'entities/old-switch.md' };

  it('asks for approval before deleting anything [orchestration]', async () => {
    const run = await start([NAS]);

    const [pending] = await run.interrupts();

    expect(pending?.value).to.include({
      kind: 'yes_no',
      approveLabel: 'Delete',
      approveType: 'destructive',
    });
    expect(await pages()).to.include(NAS.path);
  });

  it('deletes and announces it once approved [orchestration]', async () => {
    const run = await start([NAS]);

    await run.resume('Delete');

    expect(await pages()).to.not.include(NAS.path);
    expect(events).to.deep.equal([
      {
        type: 'wiki_updated',
        pageTitle: 'Old NAS',
        pageKind: 'deleted',
        wikiName: 'lab',
        path: NAS.path,
      },
    ]);
  });

  for (const answer of ['Keep', 'yes please']) {
    it(`keeps the page on the answer "${answer}" [orchestration]`, async () => {
      const run = await start([NAS]);

      await run.resume(answer);

      expect(await pages()).to.include(NAS.path);
      expect(events).to.deep.equal([]);
    });
  }

  it('does not prompt for a page that does not exist [orchestration]', async () => {
    const run = await start([{ wikiId: 'lab', path: 'entities/nope.md' }]);

    expect(await run.interrupts()).to.deep.equal([]);
    expect((await run.toolResults())[0]).to.include('not found');
  });

  it("refuses another wiki from a workspace-locked thread's wiki [orchestration]", async () => {
    await registry.create({ id: 'other', domain: 'other', tags: [] });
    const workspace = store.createWorkspace({
      name: 'Locked',
      location: join(dir, 'ws'),
      wikiId: 'other',
    });
    threadStore.upsertThreadOnFirstMessage('locked', 'locked', 'workspace', workspace.id);
    const agent = createAgent({
      model: new DeletingModel([NAS]),
      tools: [makeWikiDeletePageTool(registry, store, threadStore)],
      checkpointer: new SqliteSaver(db),
    });

    await agent.invoke(
      { messages: [{ role: 'user', content: 'go' }] },
      { configurable: { thread_id: 'locked', workspaceId: workspace.id } },
    );

    expect(await pages()).to.include(NAS.path);
    const state = await agent.graph.getState({ configurable: { thread_id: 'locked' } });
    expect(state.tasks.flatMap((t) => t.interrupts)).to.deep.equal([]);
  });

  it('prompts once for two deletes in one turn and deletes only the approved one [orchestration]', async () => {
    const run = await start([NAS, SWITCH]);
    expect(await run.interrupts()).to.have.length(1);

    await run.resume('Delete');

    expect(await pages()).to.deep.equal([SWITCH.path]);
    expect((await run.toolResults()).join('\n')).to.include('one page at a time');
  });
});
