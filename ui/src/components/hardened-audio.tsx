// The render-time half of the audio rules in ADR-0081, shared by every
// surface that plays untrusted, externally hosted audio: Markdown
// (`MarkdownAudio`) and SVG Widgets (ADR-0082). The sanitize schemas already
// restrict `src` and strip `autoplay`/`on*`; this is where the rules a schema
// can't express — it can allow or deny an attribute, not rewrite its value —
// are enforced.
//
// `preload="none"` means no request to the (untrusted) URL happens until the
// user presses play, so merely rendering content can't act as a tracking
// pixel. `controls` is forced because an audio element without controls is
// invisible. Callers add presentation (`className`, a wrapper) around it.
export function HardenedAudio(props: preact.JSX.AudioHTMLAttributes<HTMLAudioElement>) {
  const rest: Record<string, unknown> = { ...props };
  delete rest['autoplay'];
  delete rest['autoPlay'];
  return (
    <audio
      {...(rest as preact.JSX.AudioHTMLAttributes<HTMLAudioElement>)}
      controls
      preload="none"
    />
  );
}
