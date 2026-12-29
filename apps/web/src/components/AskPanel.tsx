// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Check, History, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { qk } from "@/lib/queryKeys";
import { useToast } from "@/lib/toast";
import { useQueue } from "@/lib/queue";
import { setWatchLater } from "@/lib/mediaItemApi";
import { invalidateItem } from "@/lib/invalidate";
import { addItemsToCollection } from "@/lib/bulkActions";
import { useFollowToggle } from "@/lib/useFollowToggle";
import { setMood } from "@/lib/tasteApi";
import { refreshAfterMood } from "@/lib/useMood";
import {
  addMemory,
  ask,
  deleteAllChats,
  deleteChat,
  deleteMemory,
  fetchChat,
  fetchChats,
  linkLabel,
  recordOutcome,
  renameChat,
  EMPTY_THREAD,
  type AskAction,
  type AskThread,
} from "@/lib/aiApi";
import { MomentRowContent } from "./visualRows";
import type { PhotoHit } from "@/lib/visualApi";
import { ItemRowContent } from "./searchRows";

/**
 * Ask: the chat half of ⌘K (Search is the other).
 *
 * The thread lives in the palette's state, so closing ⌘K to open a video and
 * coming back finds it as it was. Saved chats come from the server; under
 * private viewing nothing is saved and the thread is only ever here.
 */


const EXAMPLES = [
  "Something under 20 minutes with someone I follow that I haven't finished",
  "Who did I watch most this month?",
  "What am I missing from my favourite muse?",
];

export function AskPanel({
  thread,
  setThread,
  saving,
  initialDraft = "",
  onClose,
  onOpenPhotos,
}: {
  thread: AskThread;
  setThread: (next: AskThread | ((prev: AskThread) => AskThread)) => void;
  /** False under private viewing: answers aren't kept. */
  saving: boolean;
  /** Text carried over from Search ("?…" or Tab with something typed). */
  initialDraft?: string;
  onClose: () => void;
  /** Opens photos from an answer in the viewer (the palette closes first). */
  onOpenPhotos?: (photos: PhotoHit[], index: number) => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const [showRecent, setShowRecent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // Braces, not an arrow returning the call: React takes an effect's return
  // value as its cleanup, and Chrome's scrollIntoView now returns a Promise.
  useEffect(() => {
    inputRef.current?.focus();
  }, [showRecent]);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [thread.messages.length]);

  const send = useMutation({
    mutationFn: (message: string) => ask(thread.chatId, message),
    onMutate: (message) => {
      setError(null);
      setThread((t) => ({
        ...t,
        messages: [...t.messages, { id: null, role: "user", text: message, items: [], actions: [], link: null }],
      }));
    },
    onSuccess: (result) => {
      if (result.enabled === false) {
        setError("Ask is off: the chat model isn't available.");
        return;
      }
      setThread((t) => ({ chatId: result.chatId ?? t.chatId, messages: [...t.messages, result.message] }));
      if (result.chatId !== null) void queryClient.invalidateQueries({ queryKey: qk.ai.chats });
    },
    onError: (err: Error, message) => {
      setError(err.message);
      // The question goes back in the box, so it can be sent again as is.
      setThread((t) => ({ ...t, messages: t.messages.slice(0, -1) }));
      setDraft(message);
    },
  });

  function submit() {
    const message = draft.trim();
    if (!message || send.isPending) return;
    setDraft("");
    send.mutate(message);
  }

  function openVideo(id: number) {
    onClose();
    void navigate({ to: "/watch/$itemId", params: { itemId: String(id) }, search: {} });
  }

  /** A moment from visual search: the video, at that second. */
  function openMoment(id: number, at: number) {
    onClose();
    void navigate({ to: "/watch/$itemId", params: { itemId: String(id) }, search: { autoplay: true, t: at || undefined } });
  }


  function openLink(link: string) {
    onClose();
    const performer = /^\/performer\/(\d+)$/.exec(link);
    if (performer) void navigate({ to: "/performer/$performerId", params: { performerId: performer[1] } });
    else if (link === "/wanted") void navigate({ to: "/wanted" });
    else if (link === "/feed") void navigate({ to: "/feed" });
    else if (link === "/sins") void navigate({ to: "/sins" });
  }

  async function openChat(id: number) {
    try {
      const { messages } = await fetchChat(id);
      setThread({ chatId: id, messages });
      setShowRecent(false);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That chat couldn't be opened.");
    }
  }

  function setOutcome(messageIndex: number, actionIndex: number, outcome: "confirmed" | "cancelled") {
    const message = thread.messages[messageIndex];
    setThread((t) => ({
      ...t,
      messages: t.messages.map((m, i) =>
        i === messageIndex
          ? { ...m, actions: m.actions.map((a, j) => (j === actionIndex ? { ...a, outcome } : a)) }
          : m,
      ),
    }));
    if (thread.chatId !== null && message?.id != null) {
      void recordOutcome(thread.chatId, message.id, actionIndex, outcome);
    }
  }

  return (
    <div className="flex max-h-[70vh] flex-col">
      <div className="flex items-center gap-1 border-b border-border px-3 py-1.5 text-xs">
        <button
          type="button"
          onClick={() => {
            setThread(EMPTY_THREAD);
            setShowRecent(false);
            setError(null);
          }}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        >
          <Plus className="size-3.5" /> New chat
        </button>
        <button
          type="button"
          onClick={() => setShowRecent((v) => !v)}
          aria-pressed={showRecent}
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-accent/50 hover:text-foreground",
            showRecent ? "bg-accent text-foreground" : "text-muted-foreground",
          )}
        >
          <History className="size-3.5" /> Recent
        </button>
        {!saving && (
          <span className="ml-auto text-muted-foreground">Private viewing: this chat isn't saved</span>
        )}
      </div>

      {showRecent ? (
        <RecentChats
          currentId={thread.chatId}
          onOpen={openChat}
          onDeleted={(id) => {
            if (id === null || id === thread.chatId) setThread(EMPTY_THREAD);
          }}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {thread.messages.length === 0 && !send.isPending && (
            <div className="space-y-2 px-1 py-2 text-sm text-muted-foreground">
              <p>Ask about your library, your history, or StashDB, or ask for something to be done.</p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => send.mutate(example)}
                    className="rounded-full bg-secondary/70 px-2.5 py-1 text-left text-xs hover:text-foreground"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="space-y-4">
            {thread.messages.map((message, index) =>
              message.role === "user" ? (
                <div key={index} className="flex justify-end">
                  <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary/15 px-3 py-2 text-sm">
                    {message.text}
                  </p>
                </div>
              ) : (
                <div key={index} className="space-y-2">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{withBold(message.text)}</p>
                  {message.items.length > 0 && (
                    <ul className="space-y-0.5">
                      {message.items.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => openVideo(item.id)}
                            className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent/50"
                          >
                            <ItemRowContent item={item} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {(message.moments?.length ?? 0) > 0 && (
                    <ul className="space-y-0.5">
                      {message.moments!.map((moment) => (
                        <li key={`${moment.id}-${moment.atSeconds}`}>
                          <button
                            type="button"
                            onClick={() => openMoment(moment.id, moment.atSeconds)}
                            className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent/50"
                          >
                            <MomentRowContent moment={moment} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {(message.photos?.length ?? 0) > 0 && onOpenPhotos && (
                    <div className="flex flex-wrap gap-1.5 px-2">
                      {message.photos!.map((photo, photoIndex) => (
                        <button
                          key={photo.id}
                          type="button"
                          onClick={() => onOpenPhotos(message.photos!, photoIndex)}
                          aria-label={`Open ${photo.albumTitle ?? photo.title}`}
                          title={photo.albumTitle ?? photo.title}
                          className="size-16 overflow-hidden rounded-md bg-secondary opacity-90 transition-opacity hover:opacity-100"
                        >
                          <img
                            src={`/api/media-items/${photo.id}/thumbnail?w=320`}
                            alt=""
                            loading="lazy"
                            className="size-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                  {message.actions.map((action, actionIndex) => (
                    <ActionCard
                      key={actionIndex}
                      action={action}
                      onSettled={(outcome) => setOutcome(index, actionIndex, outcome)}
                      onPlay={openVideo}
                    />
                  ))}
                  {message.link && (
                    <button
                      type="button"
                      onClick={() => openLink(message.link!)}
                      className="text-xs font-semibold text-primary underline-offset-4 hover:underline"
                    >
                      {linkLabel(message.link)} →
                    </button>
                  )}
                </div>
              ),
            )}
            {send.isPending && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Thinking… the first question after a break takes longer.
              </p>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <div ref={endRef} />
        </div>
      )}

      <div className="flex items-end gap-2 border-t border-border px-3 py-2">
        <textarea
          ref={inputRef}
          value={draft}
          rows={1}
          maxLength={500}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={thread.messages.length ? "Ask a follow-up…" : "Ask anything…"}
          aria-label="Ask"
          className="max-h-32 min-h-[2.25rem] flex-1 resize-none bg-transparent py-1.5 text-sm outline-none placeholder:text-muted-foreground"
        />
        <button
          type="button"
          onClick={submit}
          disabled={!draft.trim() || send.isPending}
          aria-label="Send"
          className="mb-0.5 rounded-full bg-primary p-1.5 text-primary-foreground transition-opacity disabled:opacity-40"
        >
          <ArrowUp className="size-4" />
        </button>
      </div>
    </div>
  );
}

function RecentChats({
  currentId,
  onOpen,
  onDeleted,
}: {
  currentId: number | null;
  onOpen: (id: number) => void;
  /** The deleted chat's id, or null after Delete all. */
  onDeleted: (id: number | null) => void;
}) {
  const queryClient = useQueryClient();
  const { data: chats, isLoading } = useQuery({ queryKey: qk.ai.chats, queryFn: fetchChats });
  const [renaming, setRenaming] = useState<{ id: number; title: string } | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: qk.ai.chats });

  if (isLoading) return <p className="px-4 py-6 text-sm text-muted-foreground">Loading…</p>;
  if (!chats?.length) {
    return <p className="px-4 py-6 text-sm text-muted-foreground">No saved chats.</p>;
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
      <ul>
        {chats.map((chat) => (
          <li
            key={chat.id}
            className={cn(
              "group flex items-center gap-2 rounded-md px-2.5 py-2 text-sm hover:bg-accent/50",
              chat.id === currentId && "bg-accent/60",
            )}
          >
            {renaming?.id === chat.id ? (
              <form
                className="flex flex-1 items-center gap-1"
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (renaming.title.trim()) await renameChat(chat.id, renaming.title.trim());
                  setRenaming(null);
                  void refresh();
                }}
              >
                <input
                  autoFocus
                  value={renaming.title}
                  maxLength={100}
                  onChange={(event) => setRenaming({ id: chat.id, title: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      setRenaming(null);
                    }
                  }}
                  className="min-w-0 flex-1 rounded border border-border bg-transparent px-1.5 py-0.5 outline-none"
                />
                <button type="submit" aria-label="Save name" className="p-1 text-muted-foreground hover:text-foreground">
                  <Check className="size-3.5" />
                </button>
              </form>
            ) : (
              <>
                <button type="button" onClick={() => onOpen(chat.id)} className="min-w-0 flex-1 truncate text-left">
                  {chat.title}
                </button>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {new Date(chat.updatedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                </span>
                <button
                  type="button"
                  aria-label={`Rename ${chat.title}`}
                  onClick={() => setRenaming({ id: chat.id, title: chat.title })}
                  className="p-1 text-muted-foreground opacity-0 hover:text-foreground focus:opacity-100 group-hover:opacity-100"
                >
                  <Pencil className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${chat.title}`}
                  onClick={async () => {
                    await deleteChat(chat.id);
                    onDeleted(chat.id);
                    void refresh();
                  }}
                  className="p-1 text-muted-foreground opacity-0 hover:text-destructive focus:opacity-100 group-hover:opacity-100"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="flex justify-end px-2.5 pb-1 pt-2 text-xs">
        {confirmAll ? (
          <span className="flex items-center gap-2">
            Delete every saved chat?
            <button
              type="button"
              onClick={async () => {
                await deleteAllChats();
                setConfirmAll(false);
                onDeleted(null);
                void refresh();
              }}
              className="font-semibold text-destructive"
            >
              Delete all
            </button>
            <button type="button" onClick={() => setConfirmAll(false)} className="text-muted-foreground">
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmAll(true)} className="text-muted-foreground hover:text-destructive">
            Delete all chats
          </button>
        )}
      </div>
    </div>
  );
}

function confirmLabel(action: AskAction): string {
  return action.type === "remember" ? "Save" : action.type === "forget" ? "Forget" : "Confirm";
}

/** What a suggested action would do, in a few words. */
function describe(action: AskAction): string {
  const titles = (videos: { title: string }[]) =>
    videos.length === 1 ? `“${videos[0].title}”` : `${videos.length} videos`;
  switch (action.type) {
    case "watchLater":
      return `Add ${titles(action.videos)} to Watch Later`;
    case "queue":
      return `Add ${titles(action.videos)} to the queue`;
    case "play":
      return `Play ${titles(action.videos.slice(0, 1))}${action.videos.length > 1 ? `, then queue ${action.videos.length - 1} more` : ""}`;
    case "follow":
      return `Follow ${action.name}`;
    case "addToCollection":
      return `Add ${titles(action.videos)} to “${action.collection.name}”`;
    case "createSmartCollection":
      return `Create smart collection “${action.name}”: ${action.summary.join(", ")}`;
    case "setMood":
      return action.mood ? `Set tonight’s mood to ${action.mood.name}` : "Go back to Any mood";
    case "remember":
      return `Remember: ${action.text}`;
    case "forget":
      return `Forget: ${action.text}`;
  }
}

/**
 * One suggestion. Nothing happens until Confirm, which runs it through the
 * same calls as the app's own buttons.
 */
function ActionCard({
  action,
  onSettled,
  onPlay,
}: {
  action: AskAction;
  onSettled: (outcome: "confirmed" | "cancelled") => void;
  onPlay: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const queue = useQueue();
  const { toast } = useToast();
  const { setFollowed } = useFollowToggle();
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      switch (action.type) {
        case "watchLater":
          for (const video of action.videos) {
            await setWatchLater(video.id, true);
            invalidateItem(queryClient, video.id);
          }
          toast({ title: "Saved to Watch Later", description: describe(action) });
          break;
        case "queue":
          for (const video of action.videos) queue.add({ id: video.id, title: video.title });
          toast({ title: "Added to the queue" });
          break;
        case "play": {
          const [first, ...rest] = action.videos;
          for (const video of rest) queue.add({ id: video.id, title: video.title });
          onSettled("confirmed");
          onPlay(first.id);
          return;
        }
        case "follow":
          await setFollowed({ kind: action.kind, id: action.id, name: action.name }, true);
          break;
        case "addToCollection": {
          const result = await addItemsToCollection(
            action.videos.map((v) => v.id),
            action.collection.id,
            () => undefined,
          );
          void queryClient.invalidateQueries({ queryKey: qk.collectionItems.all });
          void queryClient.invalidateQueries({ queryKey: qk.collections });
          toast({ title: `Added to ${action.collection.name}`, description: summary(result) });
          break;
        }
        case "createSmartCollection": {
          const res = await fetch("/api/collections", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: action.name, type: "smart", smartRule: action.rule }),
          });
          if (!res.ok) {
            const detail = (await res.json().catch(() => null)) as { error?: string } | null;
            throw new Error(detail?.error ?? `Creating the collection failed: ${res.status}`);
          }
          void queryClient.invalidateQueries({ queryKey: qk.collections });
          toast({ title: `Created “${action.name}”` });
          break;
        }
        case "setMood": {
          // Until the next 6 am, like choosing it on Home.
          const state = await setMood(action.mood?.id ?? null);
          refreshAfterMood(queryClient, state);
          toast({ title: action.mood ? `Mood: ${action.mood.name}` : "Any mood" });
          break;
        }
        case "remember":
          await addMemory(action.text);
          void queryClient.invalidateQueries({ queryKey: qk.ai.memories });
          toast({ title: "Ask will remember that" });
          break;
        case "forget":
          await deleteMemory(action.id);
          void queryClient.invalidateQueries({ queryKey: qk.ai.memories });
          toast({ title: "Forgotten" });
          break;
      }
      onSettled("confirmed");
    } catch (err) {
      toast({
        title: "That didn't work",
        description: err instanceof Error ? err.message : undefined,
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  const settled = action.outcome === "confirmed" || action.outcome === "cancelled";
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-secondary/40 px-3 py-2 text-sm">
      <span className="min-w-0 flex-1">{describe(action)}</span>
      {settled ? (
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          {action.outcome === "confirmed" ? <Check className="size-3.5" /> : <X className="size-3.5" />}
          {action.outcome === "confirmed" ? "Done" : "Cancelled"}
        </span>
      ) : (
        <span className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirm()}
            className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : confirmLabel(action)}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSettled("cancelled")}
            className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
        </span>
      )}
    </div>
  );
}

function summary(result: unknown): string | undefined {
  const r = result as { failed?: number } | null;
  return r?.failed ? `${r.failed} couldn't be added` : undefined;
}

/**
 * The model writes titles in **bold**, Markdown style. Only that is turned
 * into bold text; everything else stays plain, and nothing it writes becomes
 * markup.
 */
export function withBold(text: string): ReactNode[] {
  return text.split(/\*\*([^*\n]+)\*\*/g).map((part, i) =>
    i % 2 === 1 ? (
      <strong key={i} className="font-semibold text-foreground">
        {part}
      </strong>
    ) : (
      part
    ),
  );
}
