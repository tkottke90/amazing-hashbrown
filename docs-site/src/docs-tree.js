// @ts-check
// The Docs Page tree. The directory is the tree: a folder's `index.md` is the parent page and the
// other files in that folder are its children. No frontmatter says who a page's parent is, so the
// URL, the sidebar and the breadcrumbs cannot disagree.

/** Top-level areas in sidebar order (folder names). Any other area sorts after, alphabetically. */
export const AREA_ORDER = [
  'get-started',
  'chats',
  'wiki',
  'workspaces',
  'dashboards',
  'activity-and-reports',
  'settings',
  'concepts',
  'reference',
];

/**
 * @typedef {{ title?: string, order?: number, section?: string }} PageData
 * @typedef {{ url: string, inputPath: string, data: PageData }} DocPage
 * @typedef {{
 *   url: string,
 *   title: string,
 *   page: DocPage,
 *   dir: string,
 *   isIndex: boolean,
 *   parent: DocNode | null,
 *   children: DocNode[],
 *   depth: number,
 * }} DocNode
 * @typedef {{ root: DocNode, nodes: Map<string, DocNode>, flat: DocNode[] }} DocTree
 */

const DOCS_DIR = /(?:^|\/)content\/docs\/(.+)$/;

/**
 * Where a page sits: `dir` is the folder it belongs to ('' for the docs root).
 * An `index.md` represents its own folder; any other file lives in its folder.
 * @param {string} inputPath
 */
function locate(inputPath) {
  const match = DOCS_DIR.exec(inputPath.replace(/\\/g, '/'));
  if (!match) throw new Error(`Docs Page is outside content/docs: ${inputPath}`);
  const parts = match[1].replace(/\.md$/, '').split('/');
  const leaf = /** @type {string} */ (parts.pop());
  return { dir: parts.join('/'), isIndex: leaf === 'index' };
}

/** The folder a page's parent index represents. @param {string} dir */
const parentDir = (dir) => dir.split('/').slice(0, -1).join('/');

/** @param {DocNode} a @param {DocNode} b */
function byOrderThenTitle(a, b) {
  const orderA = a.page.data.order ?? Number.MAX_SAFE_INTEGER;
  const orderB = b.page.data.order ?? Number.MAX_SAFE_INTEGER;
  if (orderA !== orderB) return orderA - orderB;
  return a.title.localeCompare(b.title);
}

/** @param {DocNode} node */
function areaRank(node) {
  const index = AREA_ORDER.indexOf(node.dir);
  return index === -1 ? AREA_ORDER.length : index;
}

/**
 * Build the tree. Throws on anything that would leave the docs half-migrated or unreachable:
 * a page without a title, a leftover `section:` field, or a folder without an `index.md`.
 * @param {DocPage[]} pages
 * @returns {DocTree}
 */
export function buildDocsTree(pages) {
  /** @type {DocNode[]} */
  const all = pages.map((page) => {
    if (!page.data.title?.trim()) throw new Error(`Docs Page has no title: ${page.inputPath}`);
    if (page.data.section !== undefined) {
      throw new Error(
        `Docs Page still has a "section:" field: ${page.inputPath}. The folder it sits in is its section now.`,
      );
    }
    const { dir, isIndex } = locate(page.inputPath);
    return {
      url: page.url,
      title: page.data.title,
      page,
      dir,
      isIndex,
      parent: null,
      children: [],
      depth: 0,
    };
  });

  /** @type {Map<string, DocNode>} */
  const indexByDir = new Map();
  for (const node of all) {
    if (!node.isIndex) continue;
    if (indexByDir.has(node.dir)) throw new Error(`Two index pages for folder "${node.dir}"`);
    indexByDir.set(node.dir, node);
  }

  for (const node of all) {
    if (!indexByDir.has(node.dir)) {
      throw new Error(
        `Folder "content/docs/${node.dir}" has no index.md (needed by ${node.page.inputPath})`,
      );
    }
  }

  const root = indexByDir.get('');
  if (!root) throw new Error('content/docs/index.md is missing: it is the docs home page');

  for (const node of all) {
    if (node === root) continue;
    // An index page hangs under its parent folder's index; any other page under its own folder's.
    const parent = indexByDir.get(node.isIndex ? parentDir(node.dir) : node.dir);
    if (!parent) throw new Error(`Folder "${parentDir(node.dir)}" has no index.md`);
    node.parent = parent;
    parent.children.push(node);
  }

  for (const node of all) {
    node.children.sort(
      node === root
        ? (a, b) => areaRank(a) - areaRank(b) || a.dir.localeCompare(b.dir)
        : byOrderThenTitle,
    );
  }

  /** @type {DocNode[]} */
  const flat = [];
  /** @param {DocNode} node @param {number} depth */
  const walk = (node, depth) => {
    node.depth = depth;
    flat.push(node);
    for (const child of node.children) walk(child, depth + 1);
  };
  walk(root, 0);

  return { root, nodes: new Map(flat.map((node) => [node.url, node])), flat };
}

/**
 * Ancestors from the docs home down to and including the page.
 * @param {DocTree} tree
 * @param {string} url
 * @returns {{ url: string, title: string }[]}
 */
export function breadcrumbs(tree, url) {
  /** @type {{ url: string, title: string }[]} */
  const trail = [];
  for (let node = tree.nodes.get(url) ?? null; node; node = node.parent) {
    trail.unshift({ url: node.url, title: node.title });
  }
  return trail;
}

/**
 * Previous and next page in depth-first order.
 * @param {DocTree} tree
 * @param {string} url
 */
export function neighbours(tree, url) {
  const index = tree.flat.findIndex((node) => node.url === url);
  return {
    prev: index > 0 ? tree.flat[index - 1] : null,
    next: index >= 0 && index < tree.flat.length - 1 ? tree.flat[index + 1] : null,
  };
}

/**
 * True when `url` is this node or anywhere beneath it: the sidebar opens exactly these branches.
 * @param {DocNode} node
 * @param {string} url
 * @returns {boolean}
 */
export function branchContains(node, url) {
  return node.url === url || node.children.some((child) => branchContains(child, url));
}
