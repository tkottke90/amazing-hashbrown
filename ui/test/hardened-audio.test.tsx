import { render } from '@testing-library/preact';
import { HardenedAudio } from '../src/components/hardened-audio';

// The one place the ADR-0081 audio rules are enforced at render time. Both
// Markdown audio and SVG Widget audio compose it, so a regression here would
// reopen autoplay / preload-tracking for both surfaces at once.
describe('HardenedAudio', () => {
  const SRC = 'https://tts.example/a.mp3';

  it('renders a native audio element with controls [unit]', () => {
    const { container } = render(<HardenedAudio src={SRC} />);
    const audio = container.querySelector('audio');
    expect(audio).not.toBeNull();
    expect(audio).toHaveAttribute('controls');
    expect(audio).toHaveAttribute('src', SRC);
  });

  it('overrides a caller-supplied preload with "none" so rendering never fetches [unit]', () => {
    const { container } = render(<HardenedAudio src={SRC} preload="auto" />);
    expect(container.querySelector('audio')).toHaveAttribute('preload', 'none');
  });

  it('never passes autoplay through, in either casing [unit]', () => {
    const props = { src: SRC, autoplay: true, autoPlay: true } as Record<string, unknown>;
    const { container } = render(<HardenedAudio {...props} />);
    expect(container.querySelector('audio')).not.toHaveAttribute('autoplay');
    expect((container.querySelector('audio') as HTMLAudioElement).autoplay).toBe(false);
  });

  it('keeps controls even when the caller passes controls={false} [unit]', () => {
    const { container } = render(<HardenedAudio src={SRC} controls={false} />);
    expect(container.querySelector('audio')).toHaveAttribute('controls');
  });

  it('passes className and other attributes through [unit]', () => {
    const { container } = render(<HardenedAudio src={SRC} className="x-class" loop title="T" />);
    const audio = container.querySelector('audio');
    expect(audio).toHaveClass('x-class');
    expect(audio).toHaveAttribute('title', 'T');
    expect(audio).toHaveAttribute('loop');
  });
});
