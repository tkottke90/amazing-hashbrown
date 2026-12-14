import type { ComponentChildren } from 'preact';
import { HardenedAudio } from '@/components/hardened-audio';

// Renderer-side half of links and audio in an SVG Widget's SVG Source
// (ADR-0082). The sanitize schema (`svgSanitizeSchema`) decides which `a` and
// `audio` survive; these components decide how they render, and own the
// attributes an author must not control — `target`/`rel` on links, and the
// `foreignObject` that an `audio` element needs in order to render inside an
// SVG at all (`foreignObject` itself stays banned in authored source).

// A `foreignObject` with no size renders nothing, so a missing or unusable
// width/height falls back to a player-sized box.
export const DEFAULT_AUDIO_WIDTH = 320;
export const DEFAULT_AUDIO_HEIGHT = 40;

function positiveNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function coordinate(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export interface SvgLinkProps {
  href?: string;
  title?: string;
  className?: string;
  id?: string;
  children?: ComponentChildren;
}

// `target`/`rel` are forced here, not allowed through the schema, so a link in
// untrusted SVG can neither stay in the dashboard tab nor keep `window.opener`.
export function SvgLink({ href, title, className, id, children }: SvgLinkProps) {
  return (
    <a
      href={href}
      title={title}
      className={className}
      id={id}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}

export interface SvgAudioProps {
  src?: string;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  loop?: boolean;
  title?: string;
  className?: string;
  id?: string;
}

// The schema strips a non-`http(s)` `src` but keeps the element, which would
// leave a player with nothing to play — render nothing instead.
export function SvgAudio({ src, x, y, width, height, loop, title, className, id }: SvgAudioProps) {
  if (!src) return null;
  return (
    <foreignObject
      x={coordinate(x)}
      y={coordinate(y)}
      width={positiveNumber(width, DEFAULT_AUDIO_WIDTH)}
      height={positiveNumber(height, DEFAULT_AUDIO_HEIGHT)}
    >
      <HardenedAudio
        src={src}
        loop={loop}
        title={title}
        className={className}
        id={id}
        style={{ width: '100%' }}
      />
    </foreignObject>
  );
}
