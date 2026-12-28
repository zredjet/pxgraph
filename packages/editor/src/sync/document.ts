// 開いているグラフファイルの状態と同期管理（SPEC 14.1）。
//
// グラフの正はファイルのみ。編集は `text -> text` の純粋操作（@pxgraph/core/edit）を即座に反映し、
// baseRevision 付きでサーバーへ書き戻す。外部変更時は SSE で自動再読込する。

import { parseJson, type ChangeEvent, type GraphResponse, type ImageEntry } from "@pxgraph/core";
import { describeChanges } from "./diff";
import type { Transport } from "./transport";

export interface EditOp {
  label: string;
  apply(text: string): string;
  /** スライダー移動や連続編集を 1 回の Undo にまとめるためのキー。 */
  mergeKey?: string;
  node?: string;
}

export type Notice =
  | { id: number; kind: "external"; lines: string[] }
  | { id: number; kind: "conflict"; lines: string[] }
  | { id: number; kind: "error"; title: string; lines: string[] };

export interface DocState {
  phase: "loading" | "ready" | "missing" | "unreachable";
  name: string;
  path: string;
  revision: string | null;
  text: string;
  images: Record<string, ImageEntry>;
  styles: Record<string, string>;
  extendsGraphs: Record<string, string>;
  broken: { line: number; column: number } | null;
  editable: boolean;
  sync: "synced" | "saving" | "offline";
  canUndo: boolean;
  canRedo: boolean;
  notices: Notice[];
  changedNodes: readonly string[];
  /** 直近の外部編集（AI 編集など）前のテキスト。レビュー・視覚差分・ワンクリック戻し用。 */
  externalBeforeText: string | null;
  files: readonly string[];
}

interface HistoryEntry {
  before: string;
  after: string;
  label: string;
  mergeKey: string | undefined;
  time: number;
}

export interface DocumentOptions {
  now?: () => number;
  retryMs?: number;
}

const MERGE_MS = 900;

export class DocumentStore {
  private state: DocState = {
    phase: "loading",
    name: "",
    path: "",
    revision: null,
    text: "",
    images: {},
    styles: {},
    extendsGraphs: {},
    broken: null,
    editable: false,
    sync: "synced",
    canUndo: false,
    canRedo: false,
    notices: [],
    changedNodes: [],
    externalBeforeText: null,
    files: [],
  };

  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private readonly retryMs: number;

  private base: { text: string; revision: string } | null = null;
  private seenRevision: string | null | undefined;
  private imagesRevision: string | undefined;
  private pending: EditOp[] = [];
  private text = "";
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private writing = false;
  private offline = false;
  private checking = false;
  private latestEvent: ChangeEvent | null = null;
  private recheck = false;
  private nextNoticeId = 1;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: (() => void) | undefined;
  private readonly writeWaiters: (() => void)[] = [];
  private readonly idleWaiters: (() => void)[] = [];

  constructor(
    private readonly transport: Transport,
    options: DocumentOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.retryMs = options.retryMs ?? 2000;
  }

  getState = (): DocState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  async start(): Promise<void> {
    await this.reload();
    this.unsubscribe = this.transport.subscribe(
      (event) => void this.onChange(event),
      (connected) => {
        if (connected === !this.offline) return;
        this.offline = !connected;
        this.publish();
        if (connected) void this.flush();
      },
    );
  }

  stop(): void {
    this.unsubscribe?.();
    clearTimeout(this.retryTimer);
  }

  edit(op: EditOp): void {
    if (!this.state.editable) return;
    const before = this.text;
    const after = op.apply(before);
    if (after === before) return;
    const time = this.now();
    const last = this.past[this.past.length - 1];
    if (
      last &&
      op.mergeKey !== undefined &&
      last.mergeKey === op.mergeKey &&
      last.after === before &&
      time - last.time < MERGE_MS
    ) {
      last.after = after;
      last.time = time;
    } else {
      this.past.push({ before, after, label: op.label, mergeKey: op.mergeKey, time });
    }
    this.future = [];
    this.pending.push(op);
    this.text = after;
    this.publish();
    void this.flush();
  }

  async switchFile(name: string): Promise<boolean> {
    if (!this.transport.switchFile) return false;
    if (name === this.state.name) return true;
    await this.settled();
    try {
      const next = await this.transport.switchFile(name);
      this.offline = false;
      this.accept(next);
      return true;
    } catch (error) {
      this.publish({
        notices: this.notice({
          kind: "error",
          title: "ファイルを切り替えられませんでした",
          lines: [error instanceof Error ? error.message : String(error)],
        }),
      });
      return false;
    }
  }

  /** 新規ファイル保存時などにトップバーのファイル一覧を即時更新する。 */
  updateFiles(files: readonly string[]): void {
    this.publish({ files: [...files] });
  }

  undo(): void {
    if (!this.state.editable) return;
    const entry = this.past.pop();
    if (!entry) return;
    this.future.push(entry);
    this.restore("元に戻す操作", entry.after, entry.before);
  }

  redo(): void {
    if (!this.state.editable) return;
    const entry = this.future.pop();
    if (!entry) return;
    this.past.push({ ...entry, mergeKey: undefined });
    this.restore("やり直す操作", entry.before, entry.after);
  }

  dismissNotice(id: number): void {
    const notice = this.state.notices.find((c) => c.id === id);
    if (!notice) return;
    this.state = {
      ...this.state,
      notices: this.state.notices.filter((c) => c.id !== id),
      changedNodes: notice.kind === "external" ? [] : this.state.changedNodes,
    };
    this.emit();
  }

  dismissExternalDiff(): void {
    if (this.state.externalBeforeText === null) return;
    this.state = {
      ...this.state,
      externalBeforeText: null,
      changedNodes: [],
    };
    this.emit();
  }

  revertExternal(): void {
    const target = this.state.externalBeforeText;
    if (target === null || !this.state.editable) return;
    this.state = {
      ...this.state,
      externalBeforeText: null,
      changedNodes: [],
      notices: this.state.notices.filter((c) => c.kind !== "external"),
    };
    this.edit({
      label: "外部変更を元に戻す",
      apply: () => target,
    });
  }

  async settled(): Promise<void> {
    while (this.writing || this.checking) {
      await new Promise<void>((done) => this.idleWaiters.push(done));
    }
  }

  /** エンジン別書き出し前に保留中の保存を確定させ、最新のファイル名とリビジョンを返す。 */
  async syncBeforeExport(): Promise<{ name: string; revision: string }> {
    if (this.offline) {
      throw new Error("サーバーに接続できないため書き出せません。接続復帰後に再度お試しください。");
    }
    if (this.pending.length > 0) {
      await this.flush();
    }
    await this.settled();
    if (this.offline || this.pending.length > 0 || !this.base || !this.state.editable) {
      throw new Error("未保存の変更または同期エラーがあるため書き出しを中止しました。保存完了後に再度お試しください。");
    }
    return { name: this.state.name, revision: this.base.revision };
  }

  private restore(label: string, from: string, to: string): void {
    this.pending.push({
      label,
      apply: (text) => {
        if (text !== from) throw new Error("ファイルが外部で変わったため、それより前には戻れません。");
        return to;
      },
    });
    this.text = to;
    this.publish();
    void this.flush();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private publish(patch: Partial<DocState> = {}): void {
    const phase = patch.phase ?? this.state.phase;
    const broken = patch.broken !== undefined ? patch.broken : this.state.broken;
    this.state = {
      ...this.state,
      ...patch,
      revision: this.base?.revision ?? null,
      text: this.text,
      editable: phase === "ready" && broken === null,
      sync: this.offline ? "offline" : this.writing || this.pending.length > 0 ? "saving" : "synced",
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    };
    this.emit();
    if (!this.writing) wake(this.writeWaiters);
    if (!this.writing && !this.checking) wake(this.idleWaiters);
  }

  private notice(
    notice:
      | Omit<Extract<Notice, { kind: "external" }>, "id">
      | Omit<Extract<Notice, { kind: "conflict" }>, "id">
      | Omit<Extract<Notice, { kind: "error" }>, "id">,
  ): Notice[] {
    const others = this.state.notices.filter((c) => c.kind !== notice.kind);
    return [...others, { ...notice, id: this.nextNoticeId++ } as Notice];
  }

  private async reload(): Promise<void> {
    let file: GraphResponse | null;
    try {
      file = await this.transport.get();
    } catch {
      this.offline = true;
      this.publish(this.base ? {} : { phase: "unreachable" });
      return;
    }
    this.offline = false;
    this.accept(file);
  }

  private async onChange(event: ChangeEvent): Promise<void> {
    this.latestEvent = event;
    if (this.checking) {
      this.recheck = true;
      return;
    }
    this.checking = true;
    try {
      do {
        this.recheck = false;
        while (this.writing) await new Promise<void>((done) => this.writeWaiters.push(done));
        const latest = this.latestEvent;
        const fileChanged = latest.file !== undefined && this.state.name !== "" && latest.file !== this.state.name;
        if (!fileChanged && latest.revision === this.seenRevision && latest.imagesRevision === this.imagesRevision) continue;
        await this.reload();
        if (!this.offline) this.imagesRevision = latest.imagesRevision;
      } while (this.recheck);
    } finally {
      this.checking = false;
      this.publish();
    }
  }

  private accept(file: GraphResponse | null): void {
    if (file === null) {
      this.seenRevision = null;
      this.pending = [];
      this.past = [];
      this.future = [];
      this.text = this.base?.text ?? "";
      this.publish({ phase: "missing", broken: null });
      return;
    }
    const files = file.files ?? (file.name ? [file.name] : []);
    const styles = file.styles ?? {};
    const extendsGraphs = file.extendsGraphs ?? {};
    const switched = this.state.path !== "" && file.path !== this.state.path;
    if (!switched && file.revision === this.seenRevision) {
      this.publish({ phase: "ready", name: file.name, path: file.path, images: file.images, styles, extendsGraphs, files });
      return;
    }
    this.rebase(file, switched);
  }

  private rebase(file: GraphResponse, switched = false): void {
    const previous = switched ? undefined : this.base?.text;
    const files = file.files ?? (file.name ? [file.name] : []);
    const styles = file.styles ?? {};
    const extendsGraphs = file.extendsGraphs ?? {};
    this.seenRevision = file.revision;
    this.past = [];
    this.future = [];
    if (switched) this.pending = [];

    const parsed = parseJson(file.text);
    if (parsed.value === undefined) {
      const m = parsed.issues[0]?.path.match(/(\d+):(\d+)/);
      const line = m ? Number(m[1]) : 1;
      const column = m ? Number(m[2]) : 1;
      const dropped = this.pending;
      this.pending = [];
      this.text = switched ? "" : (this.base?.text ?? "");
      if (switched) this.base = null;
      this.publish({
        phase: "ready",
        name: file.name,
        path: file.path,
        images: file.images,
        styles,
        extendsGraphs,
        files,
        broken: { line, column },
        ...(switched ? { notices: [], changedNodes: [], externalBeforeText: null } : {}),
        notices:
          dropped.length > 0
            ? this.notice({
                kind: "conflict",
                lines: [
                  "同時にファイルが外部で変更されました。",
                  `JSON として読めないため、${dropped.map((op) => op.label).join("、")}は取り消しました。`,
                ],
              })
            : switched
              ? []
              : this.state.notices,
      });
      return;
    }

    this.base = { text: file.text, revision: file.revision };
    let text = file.text;
    const kept: EditOp[] = [];
    const failures: string[] = [];
    for (const op of this.pending) {
      try {
        const next = op.apply(text);
        if (next === text) continue;
        text = next;
        kept.push(op);
      } catch (error) {
        failures.push(`${op.label}は取り消しました（${error instanceof Error ? error.message : String(error)}）。`);
      }
    }
    this.pending = kept;
    this.text = text;

    let notices = switched ? [] : this.state.notices;
    let changedNodes = switched ? [] : this.state.changedNodes;
    let externalBeforeText = switched ? null : this.state.externalBeforeText;
    if (previous !== undefined && previous !== file.text) {
      const changes = describeChanges(previous, file.text);
      notices = this.notice({ kind: "external", lines: changes.lines });
      changedNodes = changes.nodes;
      externalBeforeText = previous;
      this.state = { ...this.state, notices };
    }
    if (failures.length > 0) {
      notices = this.notice({ kind: "conflict", lines: ["同時にファイルが外部で変更されました。", ...failures] });
    }
    this.publish({
      phase: "ready",
      name: file.name,
      path: file.path,
      images: file.images,
      styles,
      extendsGraphs,
      files,
      broken: null,
      notices,
      changedNodes,
      externalBeforeText,
    });
    void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.writing || this.pending.length === 0 || !this.base || !this.state.editable) return;
    clearTimeout(this.retryTimer);
    this.writing = true;
    this.publish();
    try {
      while (this.pending.length > 0 && this.base && this.state.editable) {
        const text = this.text;
        const count = this.pending.length;
        const result = await this.transport.put(text, this.base.revision);
        if (result.kind === "ok") {
          this.base = { text, revision: result.revision };
          this.seenRevision = result.revision;
          this.pending.splice(0, count);
          this.offline = false;
        } else if (result.kind === "conflict") {
          this.offline = false;
          this.accept(result.file);
        } else if (result.kind === "rejected") {
          const labels = this.pending.map((op) => op.label).join("、");
          this.pending = [];
          this.past = [];
          this.future = [];
          this.text = this.base.text;
          this.publish({
            notices: this.notice({
              kind: "error",
              title: "変更を書き込めませんでした",
              lines: [`${labels}は取り消しました。${result.message}`],
            }),
          });
        } else {
          this.offline = true;
          this.retryTimer = setTimeout(() => void this.flush(), this.retryMs);
          break;
        }
      }
    } finally {
      this.writing = false;
      this.publish();
    }
  }
}

function wake(waiters: (() => void)[]): void {
  for (const done of waiters.splice(0)) done();
}
