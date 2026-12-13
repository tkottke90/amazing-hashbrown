// Progressive enhancement only: every command and page is readable without this script.

const status = (el, text) => {
  const target = el.closest('[data-doc-menu]')?.querySelector('[data-menu-status]');
  if (target) target.textContent = text;
};

function flash(button, text) {
  const original = button.dataset.label ?? button.textContent;
  button.dataset.label = original;
  button.textContent = text;
  setTimeout(() => (button.textContent = original), 1500);
}

document.addEventListener('click', async (event) => {
  const target = /** @type {HTMLElement} */ (event.target);

  const copyButton = target.closest('[data-copy-target]');
  if (copyButton) {
    const source = document.getElementById(copyButton.getAttribute('data-copy-target'));
    await navigator.clipboard.writeText(source.textContent.trim());
    flash(copyButton, 'Copied');
    return;
  }

  const markdownButton = target.closest('[data-copy-markdown]');
  if (markdownButton) {
    const url = markdownButton.closest('[data-doc-menu]').dataset.markdownUrl;
    try {
      // Same-origin path of the raw copy; the absolute URL is only for the AI prompts.
      const res = await fetch(new URL(url).pathname);
      if (!res.ok) throw new Error(String(res.status));
      await navigator.clipboard.writeText(await res.text());
      status(markdownButton, 'Copied page as Markdown');
    } catch {
      status(markdownButton, 'Could not copy this page');
    }
  }
});
