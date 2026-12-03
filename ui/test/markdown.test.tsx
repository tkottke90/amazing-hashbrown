import { fireEvent, render, screen } from '@testing-library/preact';

// Overrides the global `react-markdown` -> test/__mocks__/react-markdown.tsx
// moduleNameMapper entry for this file only, with a jest.fn() so the
// memoization tests below can assert on call counts. A file-scoped
// jest.mock() call always wins over moduleNameMapper, and doesn't affect the
// CodeBlock/MarkdownLink tests below since those never render through
// <ReactMarkdown>.
const mockReactMarkdown = jest.fn(({ children }: { children: string }) => <div>{children}</div>);
jest.mock('react-markdown', () => ({
  __esModule: true,
  default: (props: { children: string }) => mockReactMarkdown(props),
}));

// Imported via relative path (not the `@/components/markdown` alias) to bypass the
// global jest moduleNameMapper stub and exercise the real component.
import { CodeBlock, Markdown, MarkdownAudio, MarkdownLink } from '../src/components/markdown';
import { codeBlockWrap } from '@/hooks/use-chat-display-settings';

describe('MarkdownLink', () => {
  it('opens absolute http(s) links in a new tab', () => {
    const { getByText } = render(<MarkdownLink href="https://example.com">link</MarkdownLink>);
    const a = getByText('link');
    expect(a).toHaveAttribute('target', '_blank');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('opens absolute http links in a new tab', () => {
    const { getByText } = render(<MarkdownLink href="http://example.com">link</MarkdownLink>);
    const a = getByText('link');
    expect(a).toHaveAttribute('target', '_blank');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('leaves relative links untouched', () => {
    const { getByText } = render(
      <MarkdownLink href="/wiki?view=document&domain=x&page=y.md">link</MarkdownLink>,
    );
    const a = getByText('link');
    expect(a).not.toHaveAttribute('target');
    expect(a).not.toHaveAttribute('rel');
  });

  it('leaves mailto: links untouched', () => {
    const { getByText } = render(<MarkdownLink href="mailto:a@b.com">link</MarkdownLink>);
    const a = getByText('link');
    expect(a).not.toHaveAttribute('target');
    expect(a).not.toHaveAttribute('rel');
  });

  it('leaves anchor links untouched', () => {
    const { getByText } = render(<MarkdownLink href="#section">link</MarkdownLink>);
    const a = getByText('link');
    expect(a).not.toHaveAttribute('target');
    expect(a).not.toHaveAttribute('rel');
  });
});

describe('MarkdownAudio', () => {
  it('renders a native audio element with controls [unit]', () => {
    const { container } = render(<MarkdownAudio src="https://tts.example/a.mp3" />);
    const audio = container.querySelector('audio');
    expect(audio).not.toBeNull();
    expect(audio).toHaveAttribute('controls');
    expect(audio).toHaveAttribute('src', 'https://tts.example/a.mp3');
  });

  it('forces preload="none" even when the source asks for more, so nothing loads before play [unit]', () => {
    const { container } = render(<MarkdownAudio src="https://tts.example/a.mp3" preload="auto" />);
    expect(container.querySelector('audio')).toHaveAttribute('preload', 'none');
  });

  it('forces controls on even when the source omits them, so the audio is never an invisible player [unit]', () => {
    const { container } = render(
      <MarkdownAudio src="https://tts.example/a.mp3" controls={false} />,
    );
    expect(container.querySelector('audio')).toHaveAttribute('controls');
  });

  it('never applies autoplay even if it reaches the component [unit]', () => {
    const { container } = render(
      <MarkdownAudio
        src="https://tts.example/a.mp3"
        {...({ autoPlay: true, autoplay: true } as object)}
      />,
    );
    const audio = container.querySelector('audio');
    expect(audio).not.toHaveAttribute('autoplay');
    expect((audio as HTMLAudioElement).autoplay).toBe(false);
  });

  it('passes <source> children through [unit]', () => {
    const { container } = render(
      <MarkdownAudio>
        <source src="https://tts.example/a.mp3" type="audio/mpeg" />
      </MarkdownAudio>,
    );
    expect(container.querySelector('audio > source')).toHaveAttribute(
      'src',
      'https://tts.example/a.mp3',
    );
  });
});

describe('CodeBlock', () => {
  const INDENTED = '  foo\n    bar';

  beforeEach(() => {
    codeBlockWrap.value = false;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
      writable: true,
    });
  });

  it('preserves multi-space indentation in the rendered output [unit]', () => {
    const { container } = render(<CodeBlock>{INDENTED}</CodeBlock>);
    expect(container.querySelector('pre')?.textContent).toBe(INDENTED);
  });

  it('scrolls (does not wrap) by default, preserving whitespace exactly [unit]', () => {
    const { container } = render(<CodeBlock>{INDENTED}</CodeBlock>);
    const pre = container.querySelector('pre');
    expect(pre?.className).toContain('whitespace-pre');
    expect(pre?.className).toContain('overflow-x-auto');
    expect(pre?.className).not.toContain('whitespace-pre-wrap');
    expect(pre?.className).not.toContain('whitespace-pre-line');
  });

  it('wraps long lines instead of scrolling when codeBlockWrap is enabled [unit]', () => {
    codeBlockWrap.value = true;
    const { container } = render(<CodeBlock>{INDENTED}</CodeBlock>);
    const pre = container.querySelector('pre');
    expect(pre?.className).toContain('whitespace-pre-wrap');
    expect(pre?.className).toContain('break-words');
    expect(pre?.className).not.toContain('overflow-x-auto');
  });

  it('copies the unmodified, indented text to the clipboard in scroll mode [unit]', async () => {
    render(<CodeBlock>{INDENTED}</CodeBlock>);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await Promise.resolve();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(INDENTED);
  });

  it('copies the unmodified, indented text to the clipboard in wrap mode [unit]', async () => {
    codeBlockWrap.value = true;
    render(<CodeBlock>{INDENTED}</CodeBlock>);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await Promise.resolve();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(INDENTED);
  });
});

describe('Markdown (memoized)', () => {
  beforeEach(() => {
    mockReactMarkdown.mockClear();
  });

  it('skips re-rendering the underlying markdown pipeline when props are unchanged [unit]', () => {
    const { rerender } = render(<Markdown>{'hello **world**'}</Markdown>);
    expect(mockReactMarkdown).toHaveBeenCalledTimes(1);

    rerender(<Markdown>{'hello **world**'}</Markdown>);
    expect(mockReactMarkdown).toHaveBeenCalledTimes(1);
  });

  it('re-renders when children changes [unit]', () => {
    const { rerender } = render(<Markdown>{'a'}</Markdown>);
    expect(mockReactMarkdown).toHaveBeenCalledTimes(1);

    rerender(<Markdown>{'b'}</Markdown>);
    expect(mockReactMarkdown).toHaveBeenCalledTimes(2);
  });

  it('re-renders when className changes but children stays the same [unit]', () => {
    const { rerender } = render(<Markdown className="x">{'a'}</Markdown>);
    expect(mockReactMarkdown).toHaveBeenCalledTimes(1);

    rerender(<Markdown className="y">{'a'}</Markdown>);
    expect(mockReactMarkdown).toHaveBeenCalledTimes(2);
  });
});
