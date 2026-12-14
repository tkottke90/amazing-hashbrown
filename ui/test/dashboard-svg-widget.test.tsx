import { fireEvent, render, screen } from '@testing-library/preact';

jest.mock('@/services/dashboard-api', () => ({
  deleteWidget: jest.fn(),
  createWidget: jest.fn(),
  updateWidget: jest.fn(),
  updateWidgetRaw: jest.fn(),
  fetchMetricCatalog: jest.fn().mockResolvedValue([]),
  previewMetricValue: jest.fn(),
  DEFAULT_DASHBOARD_ID: 'default',
}));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));

import { SvgWidget } from '@/pages/dashboard/svg-widget';
import * as api from '@/services/dashboard-api';
import type { SvgWidget as SvgWidgetData } from '@tkottke90/amazing-hashbrown-widgets/types';

const mockDelete = api.deleteWidget as jest.MockedFunction<typeof api.deleteWidget>;

const VALID_SVG = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';

function widget(overrides: Partial<SvgWidgetData> = {}): SvgWidgetData {
  return {
    id: 'w1',
    type: 'svg',
    title: 'My Drawing',
    subtitle: 'My Subtitle',
    order: 0,
    source: 'manual',
    updatedAt: '2026-01-01T00:00:00.000Z',
    content: VALID_SVG,
    ...overrides,
  };
}

function renderWidget(w: SvgWidgetData = widget(), onChanged = jest.fn()) {
  return render(
    <SvgWidget dashboardId="default" density="compact" widget={w} onChanged={onChanged} />,
  );
}

describe('SvgWidget', () => {
  const originalConfirm = global.confirm;

  beforeEach(() => {
    jest.clearAllMocks();
    global.confirm = jest.fn(() => true);
  });

  afterEach(() => {
    global.confirm = originalConfirm;
  });

  it("passes the widget's title and subtitle to the card [unit]", () => {
    renderWidget();
    expect(screen.getByText('My Drawing')).toBeInTheDocument();
    expect(screen.getByText('My Subtitle')).toBeInTheDocument();
  });

  it('mounts a valid SVG Source inside the SVG Sandbox shadow root, not the light DOM [unit]', () => {
    const { container } = renderWidget();
    const host = container.querySelector('markdown-svg-sandbox');
    expect(host).not.toBeNull();
    expect(host?.getAttribute('data-fit')).toBe('card');
    expect(host?.shadowRoot?.querySelector('circle')).not.toBeNull();
    expect(container.querySelector('circle')).toBeNull();
    expect(screen.queryByTestId('svg-widget-invalid')).not.toBeInTheDocument();
  });

  it('shows an inline invalid state for non-SVG content instead of crashing [unit]', () => {
    renderWidget(widget({ content: '# just markdown' }));
    expect(screen.getByTestId('svg-widget-invalid')).toBeInTheDocument();
    expect(screen.getByText('My Drawing')).toBeInTheDocument();
  });

  it('shows the invalid state for an empty body [unit]', () => {
    renderWidget(widget({ content: '' }));
    expect(screen.getByTestId('svg-widget-invalid')).toBeInTheDocument();
  });

  it('does not render scripts or event handlers from the SVG Source [unit]', () => {
    const { container } = renderWidget(
      widget({
        content: '<svg><script>window.pwned=1</script><rect onclick="alert(1)"/></svg>',
      }),
    );
    const shadow = container.querySelector('markdown-svg-sandbox')?.shadowRoot;
    expect(shadow?.querySelector('script')).toBeNull();
    expect(shadow?.querySelector('rect')).not.toBeNull();
    expect(shadow?.querySelector('rect')?.getAttribute('onclick')).toBeNull();
  });

  // Links and inline audio in SVG Source (ADR-0082). The author writes `<a>`
  // and `<audio>`; the renderer owns `target`/`rel` and the `foreignObject`
  // an `<audio>` needs to render, so those can't be forged from the source.
  describe('links and audio', () => {
    const AUDIO_URL = 'http://10.0.0.7:21059/reporting/daily-briefing.mp3';

    function shadowOf(container: HTMLElement): ShadowRoot {
      const root = container.querySelector('markdown-svg-sandbox')?.shadowRoot;
      if (!root) throw new Error('no sandbox shadow root');
      return root;
    }

    // jsdom's selector engine doesn't match the camel-cased `foreignObject`
    // type selector against an SVG-namespaced element, so a plain
    // `querySelector('foreignObject')` is always null — which would also make
    // the "never renders" assertion below pass vacuously. Match localName.
    function foreignObjects(root: ShadowRoot): Element[] {
      return Array.from(root.querySelectorAll('*')).filter(
        (el) => el.localName === 'foreignObject',
      );
    }

    function audioSvg(attrs: string): string {
      return `<svg viewBox="0 0 400 100"><audio ${attrs}></audio></svg>`;
    }

    it('renders <audio> as a native player inside a generated foreignObject [unit]', () => {
      const { container } = renderWidget(
        widget({
          content: audioSvg(`src="${AUDIO_URL}" x="20" y="30" width="400" height="36"`),
        }),
      );
      const [fo] = foreignObjects(shadowOf(container));
      expect(fo).not.toBeNull();
      expect(fo?.getAttribute('x')).toBe('20');
      expect(fo?.getAttribute('y')).toBe('30');
      expect(fo?.getAttribute('width')).toBe('400');
      expect(fo?.getAttribute('height')).toBe('36');
      const audio = fo?.querySelector('audio');
      expect(audio).toHaveAttribute('src', AUDIO_URL);
      expect(audio).toHaveAttribute('controls');
      expect(audio).toHaveAttribute('preload', 'none');
    });

    it('renders the player as a real HTML element, not an SVG-namespaced one [unit]', () => {
      const { container } = renderWidget(widget({ content: audioSvg(`src="${AUDIO_URL}"`) }));
      const audio = shadowOf(container).querySelector('audio');
      expect(audio?.namespaceURI).toBe('http://www.w3.org/1999/xhtml');
    });

    it('gives the player a default size when width and height are omitted [unit]', () => {
      const { container } = renderWidget(widget({ content: audioSvg(`src="${AUDIO_URL}"`) }));
      const [fo] = foreignObjects(shadowOf(container));
      expect(fo?.getAttribute('width')).toBe('320');
      expect(fo?.getAttribute('height')).toBe('40');
    });

    it.each([
      ['zero', '0'],
      ['negative', '-5'],
      ['non-numeric', 'wide'],
    ])('falls back to the default size for a %s width/height [unit]', (_label, value) => {
      const { container } = renderWidget(
        widget({ content: audioSvg(`src="${AUDIO_URL}" width="${value}" height="${value}"`) }),
      );
      const [fo] = foreignObjects(shadowOf(container));
      expect(fo?.getAttribute('width')).toBe('320');
      expect(fo?.getAttribute('height')).toBe('40');
    });

    it('drops autoplay, muted, poster and event handlers from the source [unit]', () => {
      const { container } = renderWidget(
        widget({
          content: audioSvg(
            `src="${AUDIO_URL}" autoplay muted preload="auto" poster="https://evil.example/p.png" onplay="alert(1)"`,
          ),
        }),
      );
      const audio = shadowOf(container).querySelector('audio');
      expect(audio).not.toBeNull();
      for (const attr of ['autoplay', 'muted', 'poster', 'onplay']) {
        expect(audio).not.toHaveAttribute(attr);
      }
      expect(audio).toHaveAttribute('preload', 'none');
    });

    it('renders no player when the src is not an absolute http(s) URL [unit]', () => {
      const { container } = renderWidget(widget({ content: audioSvg('src="/local.mp3"') }));
      expect(shadowOf(container).querySelector('audio')).toBeNull();
    });

    it('discards an author-written foreignObject: its size and HTML never reach the DOM [unit]', () => {
      const { container } = renderWidget(
        widget({
          content: `<svg><foreignObject x="5" y="5" width="999" height="999"><div id="injected">html</div><audio src="${AUDIO_URL}"></audio></foreignObject></svg>`,
        }),
      );
      const root = shadowOf(container);
      expect(root.querySelector('#injected')).toBeNull();
      // The only foreignObject is the renderer's own wrapper for the audio:
      // default size and origin, not the author's 999x999 at (5,5).
      const [fo, ...extra] = foreignObjects(root);
      expect(extra).toHaveLength(0);
      expect(fo?.getAttribute('width')).toBe('320');
      expect(fo?.getAttribute('x')).toBe('0');
    });

    it('renders <a> that opens in a new tab with noopener noreferrer, whatever the source says [unit]', () => {
      const { container } = renderWidget(
        widget({
          content:
            '<svg><a href="https://example.com/x" target="_self" rel="opener"><text x="1" y="2">Open</text></a></svg>',
        }),
      );
      const link = shadowOf(container).querySelector('a');
      expect(link).toHaveAttribute('href', 'https://example.com/x');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('keeps the text wrapped by an <a> [unit]', () => {
      const { container } = renderWidget(
        widget({
          content:
            '<svg><a href="https://example.com"><text x="1" y="2">Listen now</text></a></svg>',
        }),
      );
      expect(shadowOf(container).querySelector('a text')?.textContent).toBe('Listen now');
    });

    it('drops an <a> href that is not http(s) or mailto [unit]', () => {
      const { container } = renderWidget(
        widget({ content: '<svg><a href="javascript:alert(1)"><text>x</text></a></svg>' }),
      );
      expect(shadowOf(container).querySelector('a')).not.toHaveAttribute('href');
    });
  });

  it('delete asks for confirmation, then deletes and calls onChanged [unit]', async () => {
    mockDelete.mockResolvedValue(undefined);
    const onChanged = jest.fn();
    renderWidget(widget(), onChanged);

    fireEvent.click(screen.getByTestId('widget-delete-button'));

    expect(global.confirm).toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();
    expect(mockDelete).toHaveBeenCalledWith('default', 'w1');
    expect(onChanged).toHaveBeenCalled();
  });

  it('offers an edit button [unit]', () => {
    renderWidget();
    expect(screen.getByTestId('widget-edit-button')).toBeInTheDocument();
  });
});
