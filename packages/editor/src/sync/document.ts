// 開いているグラフファイルの状態と同期管理（SPEC 14.1）。
//
// グラフの正はファイルのみ。編集は `text -> text` の純粋操作（@pxgraph/core/edit）を即座に反映し、
// baseRevision（＋対象ファイル名）付きでサーバーへ書き戻す。外部変更時は SSE で自動再読込する。

import { parseJson, type ChangeEvent, type GraphResponse, type ImageEntry } from "@pxgraph/core";
import { describeChanges } from "./diff";
import type { PutResult, Transport } from "./transport";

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

interface SwitchRequest {
  target: string;
  resolve: (ok: boolean) => void;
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

  private base: { name: string; text: string; revision: string } | null = null;
  private seenRevision: string | null | undefined;
  private imagesRevision: string | undefined;
  private pending: EditOp[] = [];
  private text = "";
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private writing = false;
  private offline = false;
  private checking = false;
  private switching = false;
  private switchQueue: SwitchRequest[] = [];
  private latestEvent: ChangeEvent | null = null;
  private recheck = false;
  private nextNoticeId = 1;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: (() => void) | undefined;
  /** SSE 購読・起動停止の世代（進行中 PUT の ACK 調整とは分離する）。 */
  private sseGen = 0;
  /** アクティブなドキュメント世代（別ファイル切替時のみ増加し、旧ファイルの PUT/GET を遮断する）。 */
  private docGen = 0;
  private stopped = false;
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
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.stopped = false;
    const gen = ++this.sseGen;

    // 停止前の進行中 PUT があれば完了・ACK 反映を待ってから最新状態を取得する（二重適用防止）
    while (this.writing) {
      await new Promise<void>((done) => this.writeWaiters.push(done));
      if (this.stopped || this.sseGen !== gen) return;
    }

    const doc = this.docGen;
    await this.reload(gen, doc);
    if (this.stopped || this.sseGen !== gen) return;

    this.unsubscribe = this.transport.subscribe(
      (event) => {
        if (this.stopped || this.sseGen !== gen) return;
        void this.onChange(event, gen);
      },
      (connected) => {
        if (this.stopped || this.sseGen !== gen) return;
        if (connected === !this.offline) return;
        this.offline = !connected;
        this.publish();
        if (connected) void this.flush();
      },
    );

    // オフライン中に保留された編集があり、リビジョン不変で復帰した場合も必ず再送を再開する
    if (!this.offline && this.pending.length > 0 && this.base && this.state.editable) {
      void this.flush();
    }
  }

  stop(): void {
    this.stopped = true;
    this.sseGen += 1;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    // 進行中スイッチの待機者はキャンセル扱いで解決する
    for (const req of this.switchQueue.splice(0)) req.resolve(false);
    // 進行中の flush() は現在の docGen に対して既存キューを最後まで送信・ACK 反映させる
  }

  edit(op: EditOp): void {
    if (!this.state.editable || this.switching) return;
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
    if (!this.transport.switchFile || this.stopped) return false;
    if (!this.switching && name === this.state.name && this.pending.length === 0) return true;

    const gen = this.sseGen;
    if (!this.switching) {
      // 未保存編集（オフライン保留分を含む）がある場合は切替前にフラッシュを必須とする
      if (this.pending.length > 0) {
        await this.flush();
      }
      if (this.writing || this.checking) {
        await this.settled();
      }
      if (this.stopped || this.sseGen !== gen) return false;
      if (this.pending.length > 0) {
        this.publish({
          notices: this.notice({
            kind: "error",
            title: "未保存の変更があるためファイルを切り替えられませんでした",
            lines: ["保存が完了してから再度ファイルを切り替えてください。"],
          }),
        });
        return false;
      }
      if (!this.switching && name === this.state.name) return true;
    }

    return await new Promise<boolean>((resolve) => {
      this.switchQueue.push({ target: name, resolve });
      if (!this.switching) {
        void this.drainSwitchQueue(gen);
      }
    });
  }

  private async drainSwitchQueue(gen: number): Promise<void> {
    if (!this.transport.switchFile || this.switching) return;
    this.switching = true;
    this.publish();
    try {
      while (this.switchQueue.length > 0 && !this.stopped && this.sseGen === gen) {
        // 最新の要求以外（古い切替予約）は即座に superseded (false) として解決し、サーバーへのリクエストを直列化する
        const latest = this.switchQueue[this.switchQueue.length - 1]!;
        const superseded = this.switchQueue.slice(0, -1);
        this.switchQueue = [];
        for (const old of superseded) old.resolve(false);

        const target = latest.target;
        try {
          const next = await this.transport.switchFile(target);
          if (this.stopped || this.sseGen !== gen) {
            latest.resolve(false);
            break;
          }
          // サーバー応答待ち中にさらに新しい切替要求が積まれていれば、この応答は破棄して次へ進む
          if (this.switchQueue.length > 0) {
            latest.resolve(false);
            continue;
          }
          this.docGen += 1;
          this.offline = false;
          this.accept(next, true);
          latest.resolve(true);
        } catch (error) {
          if (this.stopped || this.sseGen !== gen) {
            latest.resolve(false);
            break;
          }
          if (this.switchQueue.length === 0) {
            this.publish({
              notices: this.notice({
                kind: "error",
                title: "ファイルを切り替えられませんでした",
                lines: [error instanceof Error ? error.message : String(error)],
              }),
            });
          }
          latest.resolve(false);
        }
      }
    } finally {
      for (const leftover of this.switchQueue.splice(0)) leftover.resolve(false);
      this.switching = false;
      if (this.stopped) {
        wake(this.idleWaiters);
      } else {
        this.publish();
        // 切替先と同じファイルに対する新しい SSE イベントが保留されていれば最新スナップショットへ追随させる
        if (this.recheck && this.latestEvent) {
          const ev = this.latestEvent;
          this.recheck = false;
          const sameFile = ev.file === undefined || ev.file === this.state.name;
          if (sameFile && (ev.revision !== this.seenRevision || ev.imagesRevision !== this.imagesRevision)) {
            void this.onChange(ev, this.sseGen);
          }
        }
      }
    }
  }

  /** 新規ファイル保存時などにトップバーのファイル一覧を即時更新する。 */
  updateFiles(files: readonly string[]): void {
    this.publish({ files: [...files] });
  }

  undo(): void {
    if (!this.state.editable || this.switching) return;
    const entry = this.past.pop();
    if (!entry) return;
    this.future.push(entry);
    this.restore("元に戻す操作", entry.after, entry.before);
  }

  redo(): void {
    if (!this.state.editable || this.switching) return;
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
    if (target === null || !this.state.editable || this.switching) return;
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
    while (this.writing || this.checking || this.switching) {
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
      editable: phase === "ready" && broken === null && !this.switching,
      sync: this.offline ? "offline" : this.writing || this.pending.length > 0 ? "saving" : "synced",
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    };
    this.emit();
    if (!this.writing) wake(this.writeWaiters);
    if (!this.writing && !this.checking && !this.switching) wake(this.idleWaiters);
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

  private async reload(expectedGen = this.sseGen, expectedDoc = this.docGen): Promise<void> {
    let file: GraphResponse | null;
    try {
      file = await this.transport.get();
    } catch {
      if (this.stopped || this.sseGen !== expectedGen || this.docGen !== expectedDoc || this.switching) return;
      this.offline = true;
      this.publish(this.base ? {} : { phase: "unreachable" });
      return;
    }
    if (this.stopped || this.sseGen !== expectedGen || this.docGen !== expectedDoc || this.switching) return;
    this.offline = false;
    this.accept(file);
  }

  private async onChange(event: ChangeEvent, expectedGen = this.sseGen): Promise<void> {
    if (this.stopped || this.sseGen !== expectedGen) return;
    this.latestEvent = event;
    if (this.switching) {
      this.recheck = true;
      return;
    }
    if (this.checking) {
      this.recheck = true;
      return;
    }
    this.checking = true;
    try {
      do {
        this.recheck = false;
        while (this.writing) await new Promise<void>((done) => this.writeWaiters.push(done));
        if (this.stopped || this.sseGen !== expectedGen || this.switching) break;
        const latest = this.latestEvent;
        if (!latest) break;
        const fileChanged = latest.file !== undefined && this.state.name !== "" && latest.file !== this.state.name;
        if (!fileChanged && latest.revision === this.seenRevision && latest.imagesRevision === this.imagesRevision) continue;
        const doc = this.docGen;
        await this.reload(expectedGen, doc);
        if (this.stopped || this.sseGen !== expectedGen || this.docGen !== doc || this.switching) break;
        if (!this.offline) this.imagesRevision = latest.imagesRevision;
      } while (this.recheck && !this.stopped && this.sseGen === expectedGen && !this.switching);
    } finally {
      this.checking = false;
      if (this.stopped) {
        wake(this.idleWaiters);
      } else {
        this.publish();
        // 旧世代の checking ループが抜けた直後に現行世代のイベントが保留されていれば取りこぼさず実行する
        if (!this.switching && this.recheck && this.latestEvent) {
          const ev = this.latestEvent;
          this.recheck = false;
          void this.onChange(ev, this.sseGen);
        }
      }
    }
  }

  private accept(file: GraphResponse | null, forceSwitch = false): void {
    if (file === null) {
      const dropped = this.pending;
      this.seenRevision = null;
      this.pending = [];
      this.past = [];
      this.future = [];
      this.text = this.base?.text ?? "";
      this.publish({
        phase: "missing",
        broken: null,
        ...(dropped.length > 0
          ? {
              notices: this.notice({
                kind: "conflict",
                lines: [
                  "ファイルが外部で削除または移動されました。",
                  `未保存の編集（${dropped.map((op) => op.label).join("、")}）は保存できませんでした。`,
                ],
              }),
            }
          : {}),
      });
      return;
    }
    const files = file.files ?? (file.name ? [file.name] : []);
    const styles = file.styles ?? {};
    const extendsGraphs = file.extendsGraphs ?? {};
    const switched = forceSwitch || (this.state.path !== "" && file.path !== this.state.path);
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
        ...(switched ? { changedNodes: [], externalBeforeText: null } : {}),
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

    this.base = { name: file.name, text: file.text, revision: file.revision };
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
    if (!this.stopped && !this.switching) {
      void this.flush();
    }
  }

  private async flush(): Promise<void> {
    if (this.writing || this.switching || this.pending.length === 0 || !this.base || !this.state.editable) return;
    const doc = this.docGen;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.writing = true;
    this.publish();
    try {
      // 同一ドキュメント世代（docGen）の間は stop() 後も積まれた編集を最後まで送信・ACK 反映する
      while (this.docGen === doc && !this.switching && this.pending.length > 0 && this.base) {
        const text = this.text;
        const count = this.pending.length;
        const targetBase: { name: string; text: string; revision: string } = this.base;
        let result: PutResult;
        try {
          result = await this.transport.put(text, targetBase.revision, targetBase.name);
        } catch (error) {
          result = { kind: "offline", message: error instanceof Error ? error.message : String(error) };
        }
        // ファイル切替でドキュメント自体が変わっていれば旧ファイルの応答は一切適用しない
        if (this.docGen !== doc) break;

        if (result.kind === "ok") {
          this.base = { name: targetBase.name, text, revision: result.revision };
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
          this.text = targetBase.text;
          this.publish({
            notices: this.notice({
              kind: "error",
              title: "変更を書き込めませんでした",
              lines: [`${labels}は取り消しました。${result.message}`],
            }),
          });
        } else {
          this.offline = true;
          if (!this.stopped) {
            const retryGen = this.sseGen;
            this.retryTimer = setTimeout(() => {
              if (!this.stopped && this.sseGen === retryGen && this.docGen === doc) void this.flush();
            }, this.retryMs);
          }
          break;
        }
      }
    } finally {
      this.writing = false;
      if (this.stopped) {
        wake(this.writeWaiters);
        wake(this.idleWaiters);
      } else {
        this.publish();
        if (!this.offline && !this.switching && this.pending.length > 0 && this.base && this.state.editable) {
          void this.flush();
        }
      }
    }
  }
}

function wake(waiters: (() => void)[]): void {
  for (const done of waiters.splice(0)) done();
}
