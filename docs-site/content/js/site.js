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
    const path = markdownButton.closest('[data-doc-menu]').dataset.markdownPath;
    try {
      // Same-origin path of the raw copy, with the deploy's path prefix applied by the build; the
      // absolute data-markdown-url is only for the AI prompts (it can point at another host).
      const res = await fetch(path);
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

// Tabs. src/tabs.js renders `<div data-tabs><section data-tab="Title">…</section>…</div>`; without
// this script that is just stacked sections under their headings. Here it becomes a tab list, and the
// reader's choice (UI or YAML) is remembered and applied to every group on every page.
const TAB_KEY = 'docs-tab';
const DEFAULT_TAB = 'In the app';

function savedTab() {
  try {
    return localStorage.getItem(TAB_KEY);
  } catch {
    return null;
  }
}

function saveTab(title) {
  try {
    localStorage.setItem(TAB_KEY, title);
  } catch {
    // Storage blocked: the choice still applies to this page view.
  }
}

/** The tab a group should show: the saved choice if it has one, else the default, else the first. */
function pickTab(titles, preferred) {
  return [preferred, DEFAULT_TAB].find((title) => titles.includes(title)) ?? titles[0];
}

function selectTab(group, title) {
  for (const button of group.querySelectorAll('[role="tab"]')) {
    const selected = button.dataset.tab === title;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  for (const panel of group.querySelectorAll(':scope > [data-tab]')) {
    panel.hidden = panel.dataset.tab !== title;
  }
}

let tabGroupCount = 0;

function enhanceTabs(group) {
  const panels = [...group.querySelectorAll(':scope > [data-tab]')];
  const titles = panels.map((panel) => panel.dataset.tab);
  const id = `tabs-${tabGroupCount++}`;

  const list = document.createElement('div');
  list.setAttribute('role', 'tablist');
  list.className = 'tabs-list';
  panels.forEach((panel, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.id = `${id}-tab-${index}`;
    button.dataset.tab = panel.dataset.tab;
    button.textContent = panel.dataset.tab;
    button.setAttribute('aria-controls', `${id}-panel-${index}`);
    list.append(button);
    panel.id = `${id}-panel-${index}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
  });
  group.prepend(list);
  group.classList.add('tabs-enhanced');
  selectTab(group, pickTab(titles, savedTab()));

  list.addEventListener('click', (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest('[role="tab"]');
    if (!button) return;
    saveTab(button.dataset.tab);
    for (const other of document.querySelectorAll('[data-tabs]')) {
      const otherTitles = [...other.querySelectorAll(':scope > [data-tab]')].map(
        (panel) => panel.dataset.tab,
      );
      if (otherTitles.includes(button.dataset.tab)) selectTab(other, button.dataset.tab);
    }
  });

  list.addEventListener('keydown', (event) => {
    const buttons = [...list.querySelectorAll('[role="tab"]')];
    const current = buttons.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : move !== undefined && current !== -1
            ? (current + move + buttons.length) % buttons.length
            : -1;
    if (next === -1) return;
    event.preventDefault();
    buttons[next].focus();
    buttons[next].click();
  });
}

for (const group of document.querySelectorAll('[data-tabs]')) enhanceTabs(group);
