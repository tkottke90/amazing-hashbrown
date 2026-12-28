import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { flushSync } from 'preact/compat';
import { Plus, Send, Square, X, AlertTriangle, Loader2, BookOpen } from 'lucide-preact';
import { showToast } from '@/lib/toast';

import { cn, randomUUID } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { TextEllipsis } from '@/components/text-ellipsis';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { fetchMcpPrompts, fetchSkills, type SkillInfo } from '@/services/skills-api';
import { CardBadge } from '@/components/card-badge';
import { fetchThreadTools, type ThreadToolItem } from '@/services/tool-settings-api';
import {
  uploadArtifact,
  deleteArtifact,
  ACCEPTED_ATTACHMENT_TYPES,
  type UploadedArtifact,
} from '@/services/artifacts-api';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  useProviderModelPicker,
  MODEL_SUBMENU_CLOSE_GRACE_MS,
  whenMouse,
} from '@/components/provider-model-picker';
import type { FavoriteModel, ProviderInfo } from '@/hooks/use-providers';
import type { WikiDomain } from '@/services/wiki-api';
import { useIsCoarsePointer } from '@/hooks/use-is-coarse-pointer';
import { FavoriteModelItems } from '@/components/favorite-model-items';
import { openThreadToolsDrawer } from '@/hooks/use-thread-tools';
import { ThreadToolsDrawer } from '@/components/thread-tools-drawer';

// `previewUrl` is UI-local only (a blob: URL from the just-picked File,
// image attachments only) — never sent to the server. It exists purely so
// the optimistic message bubble (use-thread.ts's sendMessage) can render a
// thumbnail instantly instead of waiting on a network fetch of the real
// artifact; see attachment-tile.tsx's blur-up swap.
export type StagedAttachment = UploadedArtifact & { previewUrl?: string };

// Caps the composer header row and the sent message bubble's tile row at a
// size that doesn't need to scroll — see the design spec's "Staging
// behavior" section.
export const MAX_ATTACHMENTS_PER_MESSAGE = 4;

// A Wiki Reference staged on the composer — see GLOSSARY.md's "Wiki
// References in Chat" section and
// docs/superpowers/specs/2026-11-01-wiki-reference-chat-staging-design.md.
// Canonical definition lives here (alongside StagedAttachment); other
// components (e.g. wiki-update-message.tsx) import it from this module.
export interface StagedWikiReference {
  wikiId: string;
  path: string;
  title: string;
}

// Sub-limit on top of the shared MAX_ATTACHMENTS_PER_MESSAGE pool — a Wiki
// Reference counts *inside* that shared cap, it doesn't add a separate pool
// on top of it (see the design spec's "Caps are pooled, not independent").
export const MAX_WIKI_REFERENCES_PER_MESSAGE = 2;

// The one staging decision both the "Add to Message" button on a
// WikiUpdateMessage card and (in principle) any other future trigger call
// through, so the dedupe/cap rule lives in exactly one place. Returns the
// next array to pass to onWikiReferencesChange, or null (having already
// shown a toast) when the reference is already staged or either cap would
// be exceeded.
export function stageWikiReference(
  current: StagedWikiReference[],
  attachmentsCount: number,
  ref: StagedWikiReference,
): StagedWikiReference[] | null {
  if (current.some((r) => r.wikiId === ref.wikiId && r.path === ref.path)) {
    showToast('error', 'Already added to message');
    return null;
  }
  if (current.length >= MAX_WIKI_REFERENCES_PER_MESSAGE) {
    showToast('error', `Only ${MAX_WIKI_REFERENCES_PER_MESSAGE} wiki pages allowed per message`);
    return null;
  }
  if (attachmentsCount + current.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
    showToast(
      'error',
      `Only ${MAX_ATTACHMENTS_PER_MESSAGE} attachments/wiki references allowed per message`,
    );
    return null;
  }
  return [...current, ref];
}

export interface ChatInputProps {
  /**
   * Chips for non-text context additions (files, images, etc.), rendered in
   * the header row. Use `ChatInputChip` for each item so long names truncate
   * instead of overflowing.
   */
  header?: ComponentChildren;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  onSend: () => void;
  onStop?: () => void;
  /** Fires when the text input gains/loses focus (e.g. to hide chrome while typing). */
  onFocus?: () => void;
  onBlur?: () => void;
  /** When true, the send button becomes a stop button. */
  isGenerating?: boolean;
  disabled?: boolean;
  /** Extra actions rendered alongside the add-content menu (e.g. model switcher). */
  actions?: ComponentChildren;
  onAddFile?: () => void;
  className?: string;
  providers?: ProviderInfo[];
  /** Pinned provider/model pairs listed flat at the top of the Provider sub-menu. */
  favoriteModels?: FavoriteModel[];
  activeProvider?: string | null;
  activeModel?: string | null;
  onModelSelect?: (provider: string, model: string) => void;
  /**
   * Where a staged file upload/drop is associated — required for the
   * "Add file"/drag-and-drop attachment flow to actually work (the upload
   * endpoint needs a threadId). Omit to leave that flow inert; the rest of
   * ChatInput is unaffected.
   */
  threadId?: string;
  /**
   * The currently staged attachments (up to MAX_ATTACHMENTS_PER_MESSAGE),
   * owned by the caller — same controlled pattern as `value`/`onValueChange`.
   * The caller (which owns sending the message) clears this to `[]` once a
   * message is sent, which is what makes the chips disappear; `ChatInput`
   * itself holds no attachment state.
   */
  attachments: StagedAttachment[];
  /**
   * Fires whenever the staged attachment list changes — appended to on a
   * successful upload, filtered after an explicit remove. The caller is
   * expected to store this value and pass it back as `attachments`.
   */
  onAttachmentsChange: (attachments: StagedAttachment[]) => void;
  /**
   * The currently staged Wiki References (up to MAX_WIKI_REFERENCES_PER_MESSAGE,
   * pooled with `attachments` under the shared MAX_ATTACHMENTS_PER_MESSAGE
   * cap) — same controlled pattern as `attachments`. Staged from outside
   * ChatInput (a WikiUpdateMessage card's "Add to Message" button, via
   * stageWikiReference), not from any menu inside ChatInput itself; this
   * component only renders the chips and handles removal.
   */
  wikiReferences: StagedWikiReference[];
  /** Fires with the filtered array when a staged Wiki Reference's chip is removed. */
  onWikiReferencesChange: (refs: StagedWikiReference[]) => void;
  /**
   * Scopes the slash-command menu to a workspace: its own .agents/skills are
   * listed (badged "repo") alongside the global skills. Omit for the global
   * skill list.
   */
  workspaceId?: string;
  /**
   * Whether the workspace skips interactive shell_exec approval. Shows an
   * "Auto" chip next to the model chip when true; only rendered alongside
   * `workspaceId` (plain, non-workspace chat has no workspace to trust).
   */
  autoApproveShell?: boolean;
  /** Toggles autoApproveShell — from both the add-menu item and the chip. */
  onToggleAutoApproveShell?: () => void;
  /**
   * Wiki Domains listed in the "Orient to wiki" submenu — omit (or pass an
   * empty array) to hide the submenu entirely. See GLOSSARY.md's "Wiki
   * Orientation" section and
   * docs/superpowers/specs/2026-11-16-chat-wiki-orientation-menu-design.md.
   */
  wikiDomains?: WikiDomain[];
  /** The wiki id currently oriented to, for the submenu's checkmark. */
  activeWikiId?: string | null;
  /** Fires with the selected domain's id when a wiki is picked from the submenu. */
  onOrientToWiki?: (wikiId: string) => void;
  /** Fires when "Clear wiki orientation" is selected — only rendered when activeWikiId is set. */
  onClearWikiOrientation?: () => void;
}

export interface ChatInputChipProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  /** Renders a trailing remove (X) button that calls this when clicked. */
  onRemove?: () => void;
}

export function ChatInputChip({ className, children, onRemove, ...props }: ChatInputChipProps) {
  return (
    <span
      data-slot="chat-input-chip"
      className={cn(
        'inline-flex min-w-0 max-w-[300px] items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground',
        className,
      )}
      {...props}
    >
      <TextEllipsis>{children}</TextEllipsis>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove"
          className="shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </span>
  );
}

// Lower rank sorts first; null means "no match, excluded." A toolId match
// ranks above a name/description-only match on the theory that the id is
// what actually gets inserted — a query that happens to hit the id directly
// is the more confident match. An empty query (bare '#' just typed, still
// browsing) matches everything at the best rank, same as no filter at all.
function toolMatchRank(tool: ThreadToolItem, query: string): number | null {
  if (!query) return 0;
  const toolId = tool.toolId.toLowerCase();
  if (toolId.startsWith(query)) return 0;
  if (toolId.includes(query)) return 1;
  if (tool.name.toLowerCase().includes(query)) return 2;
  if (tool.description.toLowerCase().includes(query)) return 3;
  return null;
}

export function ChatInput({
  header,
  value,
  onValueChange,
  placeholder = 'Message...',
  onSend,
  onStop,
  onFocus,
  onBlur,
  isGenerating = false,
  disabled = false,
  actions,
  onAddFile,
  className,
  providers,
  favoriteModels = [],
  activeProvider,
  activeModel,
  onModelSelect,
  threadId,
  attachments,
  onAttachmentsChange,
  wikiReferences,
  onWikiReferencesChange,
  workspaceId,
  autoApproveShell,
  onToggleAutoApproveShell,
  wikiDomains,
  activeWikiId,
  onOrientToWiki,
  onClearWikiOrientation,
}: ChatInputProps) {
  const uploadsInFlight = useSignal<{ localId: string; filename: string }[]>([]);
  const canSend =
    !disabled && !isGenerating && value.trim().length > 0 && uploadsInFlight.value.length === 0;
  // Read once on mount (D1-D3, ADR-0061) — gates only the bare-Enter-to-send
  // branch in handleKeyDown below; the skill-menu/tool-menu Enter-confirm
  // branches above it are unaffected regardless of pointer type (D5).
  const isCoarsePointer = useIsCoarsePointer();

  const menuOpen = useSignal(false);
  const menuItems = useSignal<SkillInfo[]>([]);
  const menuIndex = useSignal(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRequest = useRef(0);

  // #tool-name autocomplete (issue #172). Unlike the /-skill menu above,
  // this must trigger anywhere in the message, not just at position 0 — see
  // findActiveHashToken below — and selection replaces only the matched
  // token span, not the whole textarea value (see selectTool).
  const toolMenuOpen = useSignal(false);
  const toolMenuItems = useSignal<ThreadToolItem[]>([]);
  const toolMenuIndex = useSignal(0);
  const toolMenuQuery = useSignal('');
  // Index of the '#' that opened the currently-active menu, or null when no
  // token is active — selectTool() needs this (plus toolMenuQuery's current
  // length) to know exactly which span of `value` to replace.
  const activeHashStart = useSignal<number | null>(null);
  const toolDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // fetchThreadTools() has no server-side search param and isn't cached
  // anywhere outside the Edit Tools drawer (ui/src/hooks/use-thread-tools.ts
  // is drawer-lifecycle-coupled, not a general-purpose cache) — fetch once
  // per thread the first time '#' is typed, then filter client-side on every
  // subsequent keystroke without refetching.
  const threadToolsCache = useSignal<{ threadId: string; tools: ThreadToolItem[] } | null>(null);
  // Captured from the native input/keydown event target on every keystroke —
  // Textarea (ui/src/components/ui/textarea.tsx) is a plain function
  // component that spreads props onto a native <textarea> without
  // forwardRef, so nothing here can rely on a ref prop reaching the DOM
  // node. Reading it off the event instead (same element either way) avoids
  // needing to touch that shared component.
  const textareaElRef = useRef<HTMLTextAreaElement | null>(null);

  const attachmentErrors = useSignal<string[]>([]);
  const dragging = useSignal(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Mirrors the controlled `attachments` prop, kept in sync every render —
  // but `stageFile` also writes to it directly (ahead of the next render)
  // the instant an upload resolves. Without that, two uploads staged
  // together both close over the same `attachments` snapshot from when
  // they started; whichever resolves second would call
  // `onAttachmentsChange([...attachments, ...])` against that stale
  // snapshot and silently clobber the first one's append instead of
  // merging. Reading/writing this ref instead of the prop directly is what
  // keeps concurrent uploads from racing each other.
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  // Mirrors the controlled `wikiReferences` prop the same way attachmentsRef
  // mirrors `attachments` — stageFiles below reads it to compute the shared
  // pooled cap without closing over a stale snapshot.
  const wikiReferencesRef = useRef(wikiReferences);
  wikiReferencesRef.current = wikiReferences;

  // Appends one file's upload to the staged list — never replaces. Multiple
  // files land here one call per file (see stageFiles below), each tracked
  // independently in uploadsInFlight so a slow upload doesn't block the
  // others, and so Send can be disabled for the exact duration any of them
  // is still in flight (see canSend above) — this is what fixes the latent
  // race where today's single-attachment flow lets Send fire before the
  // upload promise resolves, silently sending without the file.
  async function stageFile(file: File) {
    if (!threadId) return;
    const localId = randomUUID();
    uploadsInFlight.value = [...uploadsInFlight.value, { localId, filename: file.name }];

    // Local-only instant preview for images — swapped for the real artifact
    // thumbnail once it loads over the network (see attachment-tile.tsx).
    // Never sent to the server. Created inside the try below, not before
    // it: a failure here must still release the uploadsInFlight entry, not
    // leave Send disabled forever.
    let previewUrl: string | undefined;
    try {
      previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
      const uploaded = await uploadArtifact(file, threadId);
      const next = [...attachmentsRef.current, { ...uploaded, previewUrl }];
      attachmentsRef.current = next;
      onAttachmentsChange(next);
    } catch (err) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      attachmentErrors.value = [
        ...attachmentErrors.value,
        err instanceof Error ? err.message : 'Upload failed',
      ];
    } finally {
      uploadsInFlight.value = uploadsInFlight.value.filter((u) => u.localId !== localId);
    }
  }

  // Stages as many of `files` as fit under the cap, uploading each one
  // independently (stageFile appends on its own completion, so these all
  // run concurrently rather than queued). Anything past the remaining slot
  // count is rejected with a count-naming error instead of silently dropped.
  function stageFiles(files: File[]) {
    const remainingSlots =
      MAX_ATTACHMENTS_PER_MESSAGE -
      attachmentsRef.current.length -
      uploadsInFlight.value.length -
      wikiReferencesRef.current.length;
    const toUpload = files.slice(0, Math.max(0, remainingSlots));
    const skipped = files.length - toUpload.length;
    if (skipped > 0) {
      attachmentErrors.value = [
        ...attachmentErrors.value,
        `Only ${MAX_ATTACHMENTS_PER_MESSAGE} attachments allowed per message — ${skipped} file${skipped === 1 ? '' : 's'} ${skipped === 1 ? 'was' : 'were'} skipped.`,
      ];
    }
    for (const file of toUpload) void stageFile(file);
  }

  function handleFileInputChange(event: JSX.TargetedEvent<HTMLInputElement>) {
    const files = Array.from((event.target as HTMLInputElement).files ?? []);
    // Reset so selecting the same file(s) again still fires onChange.
    (event.target as HTMLInputElement).value = '';
    if (files.length) stageFiles(files);
  }

  function handleRemoveAttachment(id: string) {
    const current = attachmentsRef.current.find((a) => a.id === id);
    if (!current) return;
    const next = attachmentsRef.current.filter((a) => a.id !== id);
    attachmentsRef.current = next;
    onAttachmentsChange(next);
    if (current.previewUrl) URL.revokeObjectURL(current.previewUrl);
    // Removed before send — delete server-side too. Best effort: clear
    // local state either way, per the design's error-handling section;
    // a failed delete just leaves an orphan for the GC sweep.
    deleteArtifact(current.id).catch(() => {});
  }

  function handleRemoveWikiReference(ref: StagedWikiReference) {
    onWikiReferencesChange(
      wikiReferencesRef.current.filter((r) => !(r.wikiId === ref.wikiId && r.path === ref.path)),
    );
  }

  function handleDragOver(event: JSX.TargetedDragEvent<HTMLDivElement>) {
    if (!threadId) return;
    event.preventDefault();
    dragging.value = true;
  }

  function handleDragLeave() {
    dragging.value = false;
  }

  function handleDrop(event: JSX.TargetedDragEvent<HTMLDivElement>) {
    if (!threadId) return;
    event.preventDefault();
    dragging.value = false;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) stageFiles(files);
  }

  const activeModelImageInput =
    providers?.find((p) => p.name === activeProvider)?.models.find((m) => m.id === activeModel)
      ?.imageInput ?? false;
  const showVisionWarning = attachments.some((a) => a.requiresVision) && !activeModelImageInput;

  // App-controlled open state for the "Provider" sub-menu, mirroring
  // ProviderModelPicker's own per-provider Subs (see the comment there and
  // docs/superpowers/specs/2026-08-31-model-picker-submenu-fix-design.md).
  // This one also needs to be controlled: with only the inner per-provider
  // Sub controlled, opening it via a genuine keyboard ArrowRight collapsed
  // the entire menu tree back to the root and threw focus out to <body> —
  // Radix's own synchronous "move focus into the newly-opened content" code
  // runs immediately after onOpenChange, and when that inner content's own
  // controlled-Sub render hadn't landed yet relative to *this* Sub's own
  // uncontrolled bookkeeping, this outer Sub's tracking got corrupted and it
  // tore the whole thing down. Controlling this level too, with the same
  // flushSync-forced synchronous open, keeps both levels' state consistent
  // with what Radix expects at every step.
  const providerMenuOpen = useSignal(false);
  const providerCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Whether some provider's own model list (a separately-portaled subtree —
  // see handleProviderModelMenuOpenChange below) is currently open. While
  // true, this Sub's own close must never actually schedule: the cursor
  // leaving THIS Sub's own trigger/content fires repeatedly as it moves
  // around inside that already-open child (every one of those direct
  // pointer-leave events calls scheduleProviderMenuClose again), and only
  // one of those calls happening to route through the child-open callback
  // isn't enough to guard against the rest.
  const childMenuOpen = useSignal(false);

  function cancelProviderMenuClose() {
    if (providerCloseTimerRef.current !== null) {
      clearTimeout(providerCloseTimerRef.current);
      providerCloseTimerRef.current = null;
    }
  }

  function openProviderMenuNow() {
    cancelProviderMenuClose();
    flushSync(() => {
      providerMenuOpen.value = true;
    });
  }

  function scheduleProviderMenuClose() {
    if (childMenuOpen.peek()) return;
    cancelProviderMenuClose();
    providerCloseTimerRef.current = setTimeout(() => {
      providerCloseTimerRef.current = null;
      providerMenuOpen.value = false;
    }, MODEL_SUBMENU_CLOSE_GRACE_MS);
  }

  function keepProviderMenuOpenOnFocus() {
    if (providerMenuOpen.peek()) {
      cancelProviderMenuClose();
    }
  }

  // A provider's own model list (rendered by ProviderModelPicker) is a
  // separately-portaled DOM subtree — not a DOM descendant of this "Provider"
  // Sub's own trigger/content. So the moment the user's cursor moves off
  // this Sub's own elements and into a provider's model list, THIS Sub's
  // onPointerLeave fires and its own close timer starts, even though the
  // user is still actively using the menu — the cursor just never comes
  // back to re-enter this Sub's own DOM nodes while browsing the model
  // list. Without this signal, that timer fires on schedule and closes
  // "Provider", tearing down the open model list underneath it. Forcing
  // this Sub open whenever ProviderModelPicker reports any provider's
  // model list open — and re-arming this Sub's own close grace once that
  // reports closed — keeps the levels' liveness in sync with each other
  // instead of each one only knowing about its own direct DOM events.
  function handleProviderModelMenuOpenChange(isOpen: boolean) {
    childMenuOpen.value = isOpen;
    if (isOpen) {
      openProviderMenuNow();
    } else {
      scheduleProviderMenuClose();
    }
  }

  useEffect(() => () => cancelProviderMenuClose(), []);

  const { items: providerModelItems, sheet: providerModelSheet } = useProviderModelPicker({
    providers: providers ?? [],
    activeProvider: activeProvider ?? undefined,
    activeModel: activeModel ?? undefined,
    onSelect: (provider, model) => onModelSelect?.(provider, model),
    onAnyOpenChange: handleProviderModelMenuOpenChange,
  });

  function selectSkill(skill: SkillInfo) {
    onValueChange(`${skill.slashCommand} `);
    menuOpen.value = false;
    menuIndex.value = 0;
  }

  // Finds a '#token' whose characters run right up to `caret`, if there is
  // one — the token itself may be empty ('#' just typed with nothing after
  // it yet). Requires a word boundary before the '#' (start of string or
  // preceded by whitespace), so "issue#172" doesn't trigger. Character class
  // matches tool-syntax.ts's backend regex exactly (#([a-z0-9][a-z0-9_:-]*)),
  // loosened only to allow the in-progress empty case.
  function findActiveHashToken(
    text: string,
    caret: number,
  ): { start: number; query: string } | null {
    let i = caret;
    while (i > 0 && /[a-z0-9_:-]/.test(text[i - 1] ?? '')) i--;
    if (i === 0 || text[i - 1] !== '#') return null;
    const hashIdx = i - 1;
    if (hashIdx > 0 && !/\s/.test(text[hashIdx - 1] ?? '')) return null;
    return { start: hashIdx, query: text.slice(i, caret) };
  }

  function updateToolMenu(newValue: string, caret: number) {
    if (isGenerating || !threadId) {
      toolMenuOpen.value = false;
      activeHashStart.value = null;
      return;
    }

    const active = findActiveHashToken(newValue, caret);
    if (!active) {
      toolMenuOpen.value = false;
      activeHashStart.value = null;
      return;
    }
    activeHashStart.value = active.start;
    toolMenuQuery.value = active.query;

    function applyFilter(tools: ThreadToolItem[]) {
      const query = active!.query.toLowerCase();
      // Only enabled tools — anything else would be silently ignored if
      // picked (per tool-access.middleware.ts's own filter), so showing a
      // disabled tool here would be misleading.
      const filtered = tools
        .filter((t) => t.enabled)
        .map((t) => ({ tool: t, rank: toolMatchRank(t, query) }))
        .filter((m): m is { tool: ThreadToolItem; rank: number } => m.rank !== null)
        .sort((a, b) => a.rank - b.rank)
        .map((m) => m.tool);
      toolMenuItems.value = filtered;
      toolMenuIndex.value = 0;
      toolMenuOpen.value = filtered.length > 0;
    }

    const cached = threadToolsCache.value;
    if (cached && cached.threadId === threadId) {
      applyFilter(cached.tools);
      return;
    }

    if (toolDebounceRef.current) clearTimeout(toolDebounceRef.current);
    toolDebounceRef.current = setTimeout(() => {
      fetchThreadTools(threadId)
        .then((res) => {
          threadToolsCache.value = { threadId, tools: res.tools };
          applyFilter(res.tools);
        })
        .catch(() => {
          toolMenuOpen.value = false;
        });
    }, 150);
  }

  function selectTool(tool: ThreadToolItem) {
    const start = activeHashStart.value;
    if (start === null) return;
    const end = start + 1 + toolMenuQuery.value.length;
    const insertion = `#${tool.toolId} `;
    const newValue = value.slice(0, start) + insertion + value.slice(end);
    const newCaret = start + insertion.length;

    // Forces the parent's setState (and this component's re-render with the
    // new `value` prop) to complete synchronously, so the DOM textarea
    // already reflects newValue before setSelectionRange below runs —
    // same technique already used in this file for the provider sub-menu
    // (see openProviderMenuNow), for the same reason: without it, the
    // browser's own caret-placement default would win the race instead.
    flushSync(() => {
      onValueChange(newValue);
    });
    const el = textareaElRef.current;
    if (el) {
      el.setSelectionRange(newCaret, newCaret);
      el.focus();
    }

    toolMenuOpen.value = false;
    toolMenuIndex.value = 0;
    activeHashStart.value = null;
  }

  function handleValueChange(newValue: string) {
    onValueChange(newValue);

    if (isGenerating || !newValue.startsWith('/')) {
      menuRequest.current++;
      menuOpen.value = false;
      return;
    }

    const spaceIdx = newValue.indexOf(' ');
    if (spaceIdx !== -1) {
      // Command word complete — user is typing args; close menu
      menuRequest.current++;
      menuOpen.value = false;
      return;
    }

    const query = newValue.slice(1);

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      // Skills show as soon as they arrive: the first prompt fetch may wait on
      // a slow MCP server, so prompts are appended when they land.
      const request = ++menuRequest.current;
      let skills: SkillInfo[] = [];
      let prompts: SkillInfo[] = [];
      const show = () => {
        if (request !== menuRequest.current) return;
        menuItems.value = [...skills, ...prompts];
        menuOpen.value = menuItems.value.length > 0;
      };
      fetchSkills(query, workspaceId)
        .then((results) => {
          skills = results;
          menuIndex.value = 0;
          show();
        })
        .catch(() => {});
      void fetchMcpPrompts(query).then((results) => {
        prompts = results;
        show();
      });
    }, 150);
  }

  function handleKeyDown(event: JSX.TargetedKeyboardEvent<HTMLTextAreaElement>) {
    if (menuOpen.value) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        menuIndex.value = Math.min(menuIndex.value + 1, menuItems.value.length - 1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        menuIndex.value = Math.max(menuIndex.value - 1, 0);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        menuRequest.current++;
        menuOpen.value = false;
        return;
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        const skill = menuItems.value[menuIndex.value];
        if (skill) selectSkill(skill);
        return;
      }
    }

    if (toolMenuOpen.value) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        toolMenuIndex.value = Math.min(toolMenuIndex.value + 1, toolMenuItems.value.length - 1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        toolMenuIndex.value = Math.max(toolMenuIndex.value - 1, 0);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        toolMenuOpen.value = false;
        return;
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        const tool = toolMenuItems.value[toolMenuIndex.value];
        if (tool) selectTool(tool);
        return;
      }
    }

    // D4: on a coarse-pointer device, a bare Enter is left alone once we
    // get here (neither menu was open) — no preventDefault, no onSend. The
    // textarea's native newline-insertion default does the rest; the send
    // button remains the only way to send. Desktop behavior below is
    // byte-for-byte unchanged (D7).
    if (isCoarsePointer) return;

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (canSend) onSend();
    }
  }

  return (
    <div
      data-slot="chat-input"
      className={cn('relative w-full', className)}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPTED_ATTACHMENT_TYPES}
        onChange={handleFileInputChange}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />

      {dragging.value && (
        <div
          data-slot="chat-input-drop-overlay"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[4px] border-2 border-dashed border-primary bg-primary/5 text-xs text-primary"
        >
          Drop to attach
        </div>
      )}

      {menuOpen.value && menuItems.value.length > 0 && (
        <div
          data-slot="chat-input-slash-menu"
          className="absolute bottom-full left-0 z-50 mb-1 w-fit overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          {menuItems.value.map((skill, i) => (
            <div
              key={skill.name}
              data-slot="chat-input-slash-menu-item"
              className={cn('cursor-pointer px-3 py-2', i === menuIndex.value && 'bg-accent')}
              onMouseDown={(e) => {
                e.preventDefault();
                selectSkill(skill);
              }}
              onMouseEnter={() => {
                menuIndex.value = i;
              }}
            >
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-semibold">{skill.slashCommand}</span>
                {skill.arguments?.map((arg) => (
                  <span key={arg.name} className="font-mono text-xs text-muted-foreground">
                    {arg.required ? `${arg.name}*` : `[${arg.name}]`}
                  </span>
                ))}
                {skill.source === 'mcp' && <CardBadge variant="violet">MCP</CardBadge>}
                {skill.source === 'repo' && (
                  <CardBadge variant="violet">
                    {skill.overrides ? 'repo · overrides global' : 'repo'}
                  </CardBadge>
                )}
              </div>
              <div className="text-xs text-muted-foreground max-w-[70ch] line-clamp-4">
                {skill.description}
              </div>
            </div>
          ))}
        </div>
      )}

      {toolMenuOpen.value && toolMenuItems.value.length > 0 && (
        <div
          data-slot="chat-input-tool-menu"
          className="absolute bottom-full left-0 z-50 mb-1 w-fit overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          {toolMenuItems.value.map((tool, i) => (
            <div
              key={tool.toolId}
              className={cn('cursor-pointer px-3 py-2', i === toolMenuIndex.value && 'bg-accent')}
              onMouseDown={(e) => {
                e.preventDefault();
                selectTool(tool);
              }}
              onMouseEnter={() => {
                toolMenuIndex.value = i;
              }}
            >
              <div className="font-mono text-sm font-semibold">#{tool.toolId}</div>
              <div className="text-xs text-muted-foreground max-w-[70ch] line-clamp-3">
                {tool.description}
              </div>
            </div>
          ))}
        </div>
      )}

      <div
        className="grid w-full grid-cols-3 gap-2 overflow-hidden rounded-[4px] border border-border p-2"
        style={{
          gridTemplateAreas: `"header header header" "input input input" "actions actions send"`,
        }}
      >
        {header ||
        attachments.length > 0 ||
        wikiReferences.length > 0 ||
        uploadsInFlight.value.length > 0 ||
        attachmentErrors.value.length > 0 ? (
          <div
            data-slot="chat-input-header"
            style={{ gridArea: 'header' }}
            className="flex min-w-0 flex-wrap items-center gap-1 empty:hidden"
          >
            {header}
            {attachments.map((a) => (
              <ChatInputChip key={a.id} onRemove={() => handleRemoveAttachment(a.id)}>
                {a.displayFilename}
              </ChatInputChip>
            ))}
            {wikiReferences.map((r) => (
              <ChatInputChip
                key={`${r.wikiId}:${r.path}`}
                onRemove={() => handleRemoveWikiReference(r)}
              >
                <BookOpen className="mr-1 inline size-3" />
                {r.title}
              </ChatInputChip>
            ))}
            {uploadsInFlight.value.map((u) => (
              <ChatInputChip key={u.localId} className="opacity-60">
                <Loader2 className="mr-1 inline size-3 animate-spin" />
                {u.filename}
              </ChatInputChip>
            ))}
            {attachmentErrors.value.map((message, i) => (
              <span key={i} className="text-xs text-destructive">
                {message}
              </span>
            ))}
          </div>
        ) : null}

        <div data-slot="chat-input-body" style={{ gridArea: 'input' }} className="min-w-0">
          <Textarea
            value={value}
            onInput={(event) => {
              const target = event.target as HTMLTextAreaElement;
              textareaElRef.current = target;
              handleValueChange(target.value);
              updateToolMenu(target.value, target.selectionStart ?? target.value.length);
            }}
            onKeyDown={handleKeyDown}
            onFocus={onFocus}
            onBlur={onBlur}
            placeholder={placeholder}
            disabled={disabled}
            rows={2}
            autoComplete="off"
            data-lpignore="true"
            data-form-type="other"
            className="max-h-40 resize-none overflow-y-auto border-none bg-transparent px-1 py-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
        </div>

        <div
          data-slot="chat-input-actions"
          style={{ gridArea: 'actions' }}
          className="flex min-w-0 items-center gap-1 overflow-x-auto"
        >
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Add to message"
              className={buttonVariants({ variant: 'outline', size: 'icon-sm' })}
            >
              <Plus />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem
                onSelect={() => {
                  onAddFile?.();
                  fileInputRef.current?.click();
                }}
              >
                Add file
              </DropdownMenuItem>
              {threadId && (
                <>
                  <DropdownMenuItem onSelect={() => void openThreadToolsDrawer(threadId)}>
                    Edit tools
                  </DropdownMenuItem>
                </>
              )}
              {workspaceId && onToggleAutoApproveShell && (
                <DropdownMenuItem
                  onSelect={() => onToggleAutoApproveShell()}
                  data-testid="auto-approve-menu-item"
                >
                  {autoApproveShell ? 'Auto-approve shell: On' : 'Auto-approve shell: Off'}
                </DropdownMenuItem>
              )}
              {providers && providers.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuSub
                    open={providerMenuOpen.value}
                    onOpenChange={(open) => {
                      if (open) {
                        openProviderMenuNow();
                      } else {
                        scheduleProviderMenuClose();
                      }
                    }}
                  >
                    <DropdownMenuSubTrigger
                      onPointerEnter={whenMouse(openProviderMenuNow)}
                      onFocus={keepProviderMenuOpenOnFocus}
                      onPointerLeave={whenMouse(scheduleProviderMenuClose)}
                    >
                      Provider
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent
                      onPointerEnter={whenMouse(openProviderMenuNow)}
                      onFocus={keepProviderMenuOpenOnFocus}
                      onPointerLeave={whenMouse(scheduleProviderMenuClose)}
                    >
                      <FavoriteModelItems
                        favorites={favoriteModels}
                        activeProvider={activeProvider ?? undefined}
                        activeModel={activeModel ?? undefined}
                        onSelect={(provider, model) => onModelSelect?.(provider, model)}
                      />
                      {providerModelItems}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </>
              )}
              {wikiDomains && wikiDomains.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>Orient to wiki</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {wikiDomains.map((domain) => (
                        <DropdownMenuCheckboxItem
                          key={domain.id}
                          checked={domain.id === activeWikiId}
                          title={domain.domain}
                          onSelect={() => onOrientToWiki?.(domain.id)}
                        >
                          {domain.id}
                        </DropdownMenuCheckboxItem>
                      ))}
                      {activeWikiId && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            title="Only clears the mechanical orientation set here — if the agent oriented to a wiki itself via a tool call, that content already in the conversation can't be un-said."
                            onSelect={() => onClearWikiOrientation?.()}
                          >
                            Clear wiki orientation
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {providerModelSheet}
          {activeModel && (
            <span
              data-slot="model-chip"
              className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground"
            >
              {activeModel}
              {showVisionWarning && (
                <Tooltip>
                  <TooltipTrigger
                    type="button"
                    aria-label={`${activeModel} does not support image input`}
                    className="inline-flex size-4 items-center justify-center rounded-full bg-destructive/10"
                  >
                    <AlertTriangle className="size-3 text-destructive" />
                  </TooltipTrigger>
                  <TooltipContent>
                    {activeModel} doesn&apos;t support image input — the image attachment won&apos;t
                    be sent to the model.
                  </TooltipContent>
                </Tooltip>
              )}
            </span>
          )}
          {workspaceId && autoApproveShell && (
            <button
              type="button"
              onClick={onToggleAutoApproveShell}
              className="appearance-none border-none bg-transparent p-0"
              aria-label="Auto-approve shell is on — click to turn off"
              data-testid="auto-approve-chip"
            >
              <CardBadge variant="amber">Auto</CardBadge>
            </button>
          )}
          {actions}
        </div>

        <div
          data-slot="chat-input-send"
          style={{ gridArea: 'send' }}
          className="flex items-center justify-end"
        >
          <Button
            type="button"
            size="icon"
            aria-label={isGenerating ? 'Stop generating' : 'Send message'}
            disabled={isGenerating ? false : !canSend}
            onClick={isGenerating ? onStop : onSend}
          >
            {isGenerating ? <Square /> : <Send />}
          </Button>
        </div>
      </div>
      <ThreadToolsDrawer />
    </div>
  );
}
