import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { tool, type ToolRuntime } from '@langchain/core/tools';
import { interrupt } from '@langchain/langgraph';
import { z } from 'zod';
import type { WikiRegistry } from '@tkottke90/llm-wiki';
import {
  deleteWikiPage,
  previewWikiDelete,
  type WikiDeleteFailure,
} from '../../services/wiki-write.js';
import { wikiArchivedMessage } from '../../services/wiki-archive-guard.js';
import type { WorkspaceStore } from '../../services/workspace-store.js';
import type { ThreadStore } from '../../services/thread-store.js';
import { getActiveSseWriter } from '../active-sse-writer.js';
import { resolveToolWriteScope, wikiWriteDeniedMessage } from './wiki-write-guard.js';

const TOOL_NAME = 'wiki_delete_page';
// The answer the yes_no prompt sends back for its affirmative button.
const APPROVE = 'Delete';

const WikiDeletePageSchema = z.object({
  wikiId: z.string().describe('Wiki domain ID the page belongs to.'),
  path: z
    .string()
    .describe('Existing page path relative to the wiki root, from wiki_search or wiki_read_page.'),
  reason: z.string().describe('One line on why the page should not exist. Shown to the user.'),
});

// Ids of the delete calls in the model turn now executing.
function deleteCallIds(state: unknown): string[] {
  const messages = (state as { messages?: BaseMessage[] } | undefined)?.messages ?? [];
  const last = [...messages].reverse().find((m) => AIMessage.isInstance(m)) as
    AIMessage | undefined;
  return (last?.tool_calls ?? []).filter((c) => c.name === TOOL_NAME).map((c) => c.id ?? '');
}

function failureMessage(failure: WikiDeleteFailure, pagePath: string): string {
  switch (failure.status) {
    case 'not_found':
      return `Page not found at ${pagePath}.`;
    case 'invalid_path':
      return `${pagePath} is not a page that can be deleted.`;
    case 'wiki_unavailable':
      return 'Wiki knowledge base is not available.';
    case 'unknown_wiki':
      return `Wiki "${failure.wikiId}" is not registered. Use wiki_locate to find available domains.`;
    case 'wiki_forbidden':
      return wikiWriteDeniedMessage(failure);
    case 'wiki_archived':
      return wikiArchivedMessage(failure.wikiId);
  }
}

// The optional params are test-only, as in wiki-update-page.tool.ts.
export function makeWikiDeletePageTool(
  registry?: WikiRegistry,
  store?: WorkspaceStore,
  threadStore?: ThreadStore,
) {
  return tool(
    async ({ wikiId, path, reason }, runtime: ToolRuntime) => {
      // Only one approval can be pending per turn, so only the first of several
      // parallel delete calls prompts. Depends on the turn's messages alone, so
      // it decides the same way again on resume.
      const calls = deleteCallIds(runtime.state);
      if (calls.length > 1 && calls[0] !== runtime.toolCallId) {
        return `Not deleted: ${path}. Delete one page at a time: call ${TOOL_NAME} for it again.`;
      }

      const scope = resolveToolWriteScope(runtime, { workspaceStore: store, threadStore });
      const preview = await previewWikiDelete({ wikiId, path }, registry, scope, store);
      if (preview.status !== 'ok') return failureMessage(preview, path);

      // Everything above runs again on resume, so it must stay read-only.
      const answer = interrupt({
        kind: 'yes_no',
        question:
          `Delete "${preview.preview.title}" from wiki "${wikiId}"? Reason: ${reason}. ` +
          `Pages linking to it: ${preview.preview.backlinks.length}.`,
        approveLabel: APPROVE,
        approveType: 'destructive',
        rejectLabel: 'Keep',
      });
      if (answer !== APPROVE) {
        return `Not deleted: the user did not approve deleting ${path}. Do not retry.`;
      }

      const outcome = await deleteWikiPage({ wikiId, path }, registry, scope, store);
      if (outcome.status !== 'deleted') return failureMessage(outcome, path);

      const { title, trashPath, editedPages, externalLinks } = outcome.result;
      const threadId = runtime.configurable?.thread_id as string | undefined;
      getActiveSseWriter(threadId ?? '')?.({
        type: 'wiki_updated',
        pageTitle: title,
        pageKind: 'deleted',
        wikiName: wikiId,
        path,
      });

      const edited = editedPages.length ? ` Unlinked in: ${editedPages.join(', ')}.` : '';
      const external = externalLinks.length
        ? ` Links from other wikis are now broken: ${externalLinks
            .map((l) => `${l.wikiId}:${l.path}`)
            .join(', ')}.`
        : '';
      return `Deleted ${path}. It is now at ${trashPath}.${edited}${external}`;
    },
    {
      name: TOOL_NAME,
      description:
        'Delete a wiki page that should not exist (obsolete, duplicate or wrong). The user ' +
        'approves each delete. Links to the page become plain text. Use this instead of ' +
        'emptying a page or rewriting it to say it was removed.',
      schema: WikiDeletePageSchema,
    },
  );
}
