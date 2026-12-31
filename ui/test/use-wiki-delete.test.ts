import {
  activeDomainId,
  activePage,
  activePagePath,
  closePage,
  deleteNotice,
  removePage,
} from '@/pages/wiki/use-wiki';
import type { WikiPageContent } from '@/services/wiki-api';

const PAGE: WikiPageContent = {
  filename: 'entities/old-nas.md',
  title: 'Old NAS',
  type: 'entity',
  frontmatter: {},
  content: '',
};

const respond = (ok: boolean, body: unknown, status = ok ? 200 : 409) =>
  jest.fn().mockResolvedValue({ ok, status, json: () => Promise.resolve(body) });

describe('wiki page delete actions', () => {
  beforeEach(() => {
    activeDomainId.value = 'lab';
    activePage.value = PAGE;
    activePagePath.value = PAGE.filename;
    deleteNotice.value = null;
  });

  it('closes the page and names links left in other wikis', async () => {
    global.fetch = respond(true, {
      externalLinks: [{ wikiId: 'other', path: 'entities/notes.md' }],
    }) as unknown as typeof fetch;

    await removePage('lab', PAGE.filename);

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/v1/wiki/domains/lab/pages/entities/old-nas.md',
      { method: 'DELETE' },
    );
    expect(activePage.value).toBeNull();
    expect(deleteNotice.value).toContain('other:entities/notes.md');
  });

  it('keeps the page open when the API refuses', async () => {
    global.fetch = respond(false, { error: 'Wiki is archived' }) as unknown as typeof fetch;

    await expect(removePage('lab', PAGE.filename)).rejects.toThrow('Wiki is archived');

    expect(activePage.value).toBe(PAGE);
  });

  it('closes only the page that was deleted', () => {
    closePage('lab', 'entities/other.md');
    expect(activePage.value).toBe(PAGE);

    closePage('lab', PAGE.filename);
    expect(activePage.value).toBeNull();
  });
});
