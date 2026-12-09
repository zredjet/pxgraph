// JSON の文字列を、値ごとの位置（開始と終了）つきの木にする（SPEC 14.1）。
//
// エディタと `pxgraph set` は、グラフファイルを「読んで JSON として書き直す」のではなく、
// 「変える値の文字位置だけを置き換える」。未編集行は 1 バイトも変えない。

export type CstNode = CstObject | CstArray | CstLeaf;

export interface CstObject {
  kind: "object";
  /** `{` の位置。 */
  start: number;
  /** `}` の次の位置。 */
  end: number;
  members: CstMember[];
}

export interface CstArray {
  kind: "array";
  start: number;
  end: number;
  items: CstNode[];
}

export interface CstLeaf {
  kind: "string" | "number" | "literal";
  start: number;
  end: number;
}

export interface CstMember {
  key: string;
  /** キーの開き引用符の位置。 */
  keyStart: number;
  /** キーの閉じ引用符の次の位置。 */
  keyEnd: number;
  value: CstNode;
}

class Abort extends Error {}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

class Reader {
  pos = 0;

  constructor(readonly text: string) {
    if (text.charCodeAt(0) === 0xfeff) this.pos = 1;
  }

  skipSpace(): void {
    for (;;) {
      const ch = this.text[this.pos];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") this.pos++;
      else return;
    }
  }

  value(): CstNode {
    this.skipSpace();
    const ch = this.text[this.pos];
    if (ch === "{") return this.object();
    if (ch === "[") return this.array();
    if (ch === '"') {
      const start = this.pos;
      this.string();
      return { kind: "string", start, end: this.pos };
    }
    if (ch === "-" || (ch !== undefined && ch >= "0" && ch <= "9")) {
      NUMBER.lastIndex = this.pos;
      const match = NUMBER.exec(this.text);
      if (!match) throw new Abort();
      const start = this.pos;
      this.pos += match[0].length;
      return { kind: "number", start, end: this.pos };
    }
    for (const word of ["true", "false", "null"]) {
      if (this.text.startsWith(word, this.pos)) {
        const start = this.pos;
        this.pos += word.length;
        return { kind: "literal", start, end: this.pos };
      }
    }
    throw new Abort();
  }

  private object(): CstObject {
    const start = this.pos;
    const members: CstMember[] = [];
    this.pos++;
    this.skipSpace();
    if (this.text[this.pos] === "}") {
      this.pos++;
      return { kind: "object", start, end: this.pos, members };
    }
    for (;;) {
      this.skipSpace();
      if (this.text[this.pos] !== '"') throw new Abort();
      const keyStart = this.pos;
      const key = this.string();
      const keyEnd = this.pos;
      this.skipSpace();
      if (this.text[this.pos] !== ":") throw new Abort();
      this.pos++;
      members.push({ key, keyStart, keyEnd, value: this.value() });
      this.skipSpace();
      const next = this.text[this.pos];
      this.pos++;
      if (next === "}") return { kind: "object", start, end: this.pos, members };
      if (next !== ",") throw new Abort();
    }
  }

  private array(): CstArray {
    const start = this.pos;
    const items: CstNode[] = [];
    this.pos++;
    this.skipSpace();
    if (this.text[this.pos] === "]") {
      this.pos++;
      return { kind: "array", start, end: this.pos, items };
    }
    for (;;) {
      items.push(this.value());
      this.skipSpace();
      const next = this.text[this.pos];
      this.pos++;
      if (next === "]") return { kind: "array", start, end: this.pos, items };
      if (next !== ",") throw new Abort();
    }
  }

  private string(): string {
    const start = this.pos;
    this.pos++;
    for (;;) {
      const code = this.text.charCodeAt(this.pos);
      if (Number.isNaN(code) || code < 0x20) throw new Abort();
      if (code === 0x5c) this.pos += 2;
      else if (code === 0x22) {
        this.pos++;
        break;
      } else this.pos++;
    }
    try {
      return JSON.parse(this.text.slice(start, this.pos)) as string;
    } catch {
      throw new Abort();
    }
  }
}

/** JSON を位置つきの木にする。JSON として読めなければ null。 */
export function parseCst(text: string): CstNode | null {
  const reader = new Reader(text);
  try {
    const root = reader.value();
    reader.skipSpace();
    return reader.pos === text.length ? root : null;
  } catch (error) {
    if (error instanceof Abort) return null;
    throw error;
  }
}

/** オブジェクトの中からキーが一致する要素を探す。 */
export function findMember(node: CstNode | undefined, key: string): CstMember | undefined {
  if (node?.kind !== "object") return undefined;
  for (let i = node.members.length - 1; i >= 0; i--) {
    if (node.members[i]!.key === key) return node.members[i];
  }
  return undefined;
}

/** パス（キーか配列の番号の並び）をたどって値の位置を返す。なければ undefined。 */
export function nodeAt(root: CstNode, path: readonly (string | number)[]): CstNode | undefined {
  let node: CstNode | undefined = root;
  for (const step of path) {
    if (node === undefined) return undefined;
    if (typeof step === "number") node = node.kind === "array" ? node.items[step] : undefined;
    else node = findMember(node, step)?.value;
  }
  return node;
}

/** 木の値を JavaScript の値として読む。 */
export function valueOf(text: string, node: CstNode): unknown {
  return JSON.parse(text.slice(node.start, node.end));
}
