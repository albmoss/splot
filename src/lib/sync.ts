import { useSyncExternalStore } from "react";
import type { FolderChange, NoteChange } from "../../shared/types.ts";
import { ApiError, api } from "./api.ts";
import { baseOf, db, fromServer, getMeta, mergeNote, setMeta } from "./db.ts";
import { ensureDemoSeeded, IS_DEMO } from "./demo.ts";
import { hasDraft } from "./draft.ts";
import { uploadPendingFiles } from "./files.ts";

export type SyncStatus = "idle" | "syncing" | "offline" | "error" | "signed-out";

const PING_MS = 25_000;
const POLL_MS = 60_000;

class SyncEngine {
  status: SyncStatus = "idle";
  proposals = 0;
  ideas = 0;
  feedUnread = 0;
  panelCards = 0;
  private listeners = new Set<() => void>();
  private timer: number | undefined;
  private running = false;
  private again = false;
  private started = false;
  private bound = false;
  private socket: WebSocket | null = null;
  private socketRetry = 1_000;
  private socketTimer: number | undefined;
  private pingTimer: number | undefined;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private setStatus(status: SyncStatus) {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.listeners) listener();
  }

  setProposals(count: number) {
    if (this.proposals === count) return;
    this.proposals = count;
    for (const listener of this.listeners) listener();
  }

  setIdeas(count: number) {
    if (this.ideas === count) return;
    this.ideas = count;
    for (const listener of this.listeners) listener();
  }

  setFeedUnread(count: number) {
    if (this.feedUnread === count) return;
    this.feedUnread = count;
    for (const listener of this.listeners) listener();
  }

  setPanelCards(count: number) {
    if (this.panelCards === count) return;
    this.panelCards = count;
    for (const listener of this.listeners) listener();
  }

  start() {
    if (this.started) return;
    this.started = true;
    if (!this.bound) {
      this.bound = true;
      window.addEventListener("online", () => {
        this.schedule(0);
        this.connect();
      });
      window.addEventListener("offline", () => this.started && this.setStatus("offline"));
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") return;
        if (!IS_DEMO && this.socket && this.socket.readyState !== WebSocket.OPEN && this.socket.readyState !== WebSocket.CONNECTING) {
          this.dropSocket(this.socket);
        }
        this.schedule(0);
        if (!IS_DEMO) this.connect();
      });
      window.setInterval(() => {
        if (document.visibilityState === "visible") this.schedule(0);
      }, POLL_MS);
    }
    if (IS_DEMO) {
      void ensureDemoSeeded().then(({ proposals, ideas, feedUnread, panelCards }) => {
        this.setProposals(proposals);
        this.setIdeas(ideas);
        this.setFeedUnread(feedUnread);
        this.setPanelCards(panelCards);
        this.schedule(0);
      });
      return;
    }
    this.connect();
    this.schedule(0);
  }

  stop() {
    this.started = false;
    clearTimeout(this.timer);
    clearTimeout(this.socketTimer);
    clearInterval(this.pingTimer);
    this.socket?.close();
    this.socket = null;
  }

  schedule(delay = 700) {
    if (!this.started) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.run(), delay);
  }

  async run() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.once();
      } while (this.again);
      this.setStatus("idle");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        this.setStatus("signed-out");
      } else if (!navigator.onLine || error instanceof TypeError) {
        this.setStatus("offline");
        if (navigator.onLine) this.schedule(10_000);
      } else {
        console.error(error);
        this.setStatus("error");
        this.schedule(15_000);
      }
    } finally {
      this.running = false;
    }
  }

  private async once() {
    if (!this.started) return;
    if (IS_DEMO) await ensureDemoSeeded();
    if (this.status !== "offline" && this.status !== "error") this.setStatus("syncing");
    await db.transaction("rw", db.notes, async () => {
      for (const note of await db.notes.filter((n) => n.incoming !== undefined).toArray()) {
        if (note.incoming && !hasDraft(note.id)) await db.notes.put(mergeNote(note, note.incoming, note.body));
      }
    });
    await uploadPendingFiles();
    const since = await getMeta("lastRev", 0);
    const dirty = await db.notes.where("dirty").equals(1).toArray();
    const dirtyFolders = await db.folders.where("dirty").equals(1).toArray();
    const changes: NoteChange[] = dirty.map((n) => ({
      id: n.id,
      body: n.body,
      pinned: n.pinned,
      createdAt: n.createdAt,
      editedAt: n.editedAt,
      updatedAt: n.updatedAt,
      deletedAt: n.deletedAt,
      baseRev: n.rev,
      folderId: n.folderId ?? null,
      kind: n.kind,
    }));
    const folders: FolderChange[] = dirtyFolders.map((f) => ({
      id: f.id,
      name: f.name,
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
      deletedAt: f.deletedAt,
    }));
    const res = await api.sync({ since, changes, merge: true, folders });
    if (!this.started) return;
    const pushedAt = new Map(dirty.map((n) => [n.id, n.updatedAt]));
    const foldersPushedAt = new Map(dirtyFolders.map((f) => [f.id, f.updatedAt]));
    const applied = new Set(res.applied);
    let followUp = false;

    await db.transaction("rw", db.notes, db.folders, db.meta, db.pageHistory, async () => {
      for (const remote of res.folders) {
        const local = await db.folders.get(remote.id);
        if (local?.dirty === 1 && local.updatedAt !== foldersPushedAt.get(remote.id)) {
          followUp = true;
          continue;
        }
        await db.folders.put({ ...remote, dirty: 0 });
      }
      for (const remote of res.notes) {
        const local = await db.notes.get(remote.id);
        if (!local) {
          await db.notes.put(fromServer(remote));
          continue;
        }
        const draft = hasDraft(remote.id);
        const changedSincePush = local.dirty === 1 && local.updatedAt !== pushedAt.get(remote.id);
        if (applied.has(remote.id)) {
          if (changedSincePush || draft) {
            await db.notes.update(remote.id, { rev: remote.rev, base: baseOf(remote) });
            followUp = true;
          } else {
            await db.notes.put(fromServer(remote));
          }
          continue;
        }
        if (draft) {
          await db.notes.update(remote.id, { incoming: remote });
          followUp = true;
        } else if (local.dirty === 1) {
          await db.notes.put(mergeNote(local, remote, local.body));
          followUp = true;
        } else {
          await db.notes.put(fromServer(remote));
        }
      }
      if (res.purged.length) {
        await db.notes.bulkDelete(res.purged);
        await db.pageHistory.bulkDelete(res.purged);
      }
      await setMeta("lastRev", res.rev);
    });
    if (followUp) this.schedule(1_000);
  }

  private dropSocket(socket: WebSocket) {
    try {
      socket.close();
    } catch {}
    if (this.socket !== socket) return;
    this.socket = null;
    clearInterval(this.pingTimer);
    if (!this.started) return;
    clearTimeout(this.socketTimer);
    this.socketTimer = window.setTimeout(() => this.connect(), this.socketRetry);
    this.socketRetry = Math.min(this.socketRetry * 2, 30_000);
  }

  private connect() {
    if (!this.started || this.socket || !navigator.onLine) return;
    const url = new URL("/api/ws", location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    this.socket = socket;
    let alive = true;
    socket.addEventListener("open", () => {
      this.socketRetry = 1_000;
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (!alive) {
          this.dropSocket(socket);
          return;
        }
        alive = false;
        if (socket.readyState === WebSocket.OPEN) socket.send("ping");
      }, PING_MS);
      this.schedule(0);
    });
    socket.addEventListener("message", async (event) => {
      alive = true;
      if (event.data === "pong") return;
      const message = JSON.parse(String(event.data)) as {
        type: string;
        rev: number;
        proposals?: number;
        ideas?: number;
        feedUnread?: number;
        panelCards?: number;
      };
      if (message.type !== "rev") return;
      this.setProposals(message.proposals ?? 0);
      if (typeof message.ideas === "number") this.setIdeas(message.ideas);
      if (typeof message.feedUnread === "number") this.setFeedUnread(message.feedUnread);
      if (typeof message.panelCards === "number") this.setPanelCards(message.panelCards);
      if (message.rev > (await getMeta("lastRev", 0))) this.schedule(0);
    });
    socket.addEventListener("close", () => this.dropSocket(socket));
  }
}

export const sync = new SyncEngine();

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(sync.subscribe, () => sync.status);
}

export function usePendingProposals(): number {
  return useSyncExternalStore(sync.subscribe, () => sync.proposals);
}

export function useUnratedIdeas(): number {
  return useSyncExternalStore(sync.subscribe, () => sync.ideas);
}

export function useFeedUnread(): number {
  return useSyncExternalStore(sync.subscribe, () => sync.feedUnread);
}

export function usePanelCards(): number {
  return useSyncExternalStore(sync.subscribe, () => sync.panelCards);
}
