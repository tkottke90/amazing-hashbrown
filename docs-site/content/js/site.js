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

// Theme toggle. The initial theme is applied by the inline <head> script; this only flips and persists it.
const themeButton = document.querySelector('[data-theme-toggle]');

function syncThemeButton() {
  const dark = document.documentElement.dataset.theme === 'dark';
  themeButton?.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
}

syncThemeButton();
themeButton?.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('theme', next);
  } catch {
    // Storage blocked: the toggle still works for this page view.
  }
  syncThemeButton();
});
