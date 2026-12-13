// @ts-check
// Builds the "Open in Claude / ChatGPT" links for a Docs Page.

/**
 * @param {string} markdownUrl Absolute URL of the page's raw .md copy
 */
export function buildPrompt(markdownUrl) {
  return `Read ${markdownUrl} so I can ask questions about it.`;
}

/**
 * @param {string} markdownUrl
 */
export function openInClaudeUrl(markdownUrl) {
  return `https://claude.ai/new?q=${encodeURIComponent(buildPrompt(markdownUrl))}`;
}

/**
 * @param {string} markdownUrl
 */
export function openInChatGptUrl(markdownUrl) {
  return `https://chatgpt.com/?q=${encodeURIComponent(buildPrompt(markdownUrl))}`;
}
