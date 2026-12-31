// JSON パーサ。
// JSON.parse を使わない理由:
//   - エラーの場所（行:列）と修正方法を日本語で出す
//   - 末尾カンマ・コメント・単一引用符などよくある誤りを名指しする
//   - キーの重複を検出する

import type { Issue, JsonArray, JsonObject, JsonValue } from "./types";

export interface JsonParseResult {
  value: JsonValue | undefined;
  issues: Issue[];
}

class Abort extends Error {}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

class Parser {
  private pos = 0;
  readonly issues: Issue[] = [];

  constructor(private readonly text: string) {
    if (text.charCodeAt(0) === 0xfeff) this.pos = 1;
  }

  parse(): JsonValue {
    const value = this.value("");
    this.skipSpace();
    if (this.pos < this.text.length) this.fail("JSON の後ろに余分な文字があります。", "余分な文字を消す。");
    return value;
  }

  private where(pos: number): string {
    let line = 1;
    let lineStart = 0;
    for (let i = 0; i < pos; i++) {
      if (this.text.charCodeAt(i) === 10) {
        line++;
        lineStart = i + 1;
      }
    }
    return `${line}:${pos - lineStart + 1}`;
  }

  private fail(message: string, hint?: string, pos = this.pos): never {
    this.issues.push({ severity: "error", code: "E_PARSE", path: this.where(pos), message, ...(hint ? { hint } : {}) });
    throw new Abort();
  }

  private skipSpace(): void {
    for (;;) {
      const ch = this.text[this.pos];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        this.pos++;
      } else if (ch === "/" && (this.text[this.pos + 1] === "/" || this.text[this.pos + 1] === "*")) {
        this.fail("JSON にコメントは書けません。", 'コメントを消す。意図を残すならノードの "comment" に書く。');
      } else {
        return;
      }
    }
  }

  private value(path: string): JsonValue {
    this.skipSpace();
    const ch = this.text[this.pos];
    if (ch === undefined) this.fail("JSON が途中で終わっています。", "閉じていない { や [ を閉じる。");
    if (ch === "{") return this.object(path);
    if (ch === "[") return this.array(path);
    if (ch === '"') return this.string();
    if (ch === "-" || (ch >= "0" && ch <= "9")) return this.number();
    if (ch === "'") this.fail("文字列は二重引用符で囲みます。", `' を " に変える。`);
    if (ch === "." || ch === "+") this.fail("数値の書き方が違います。", "0.5 のように符号 + を付けず整数部から書く。");
    for (const [word, literal] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const) {
      if (this.text.startsWith(word, this.pos)) {
        this.pos += word.length;
        return literal;
      }
    }
    if (ch === "}" || ch === "]") this.fail(`値が必要な場所に "${ch}" があります。`, "欠けている値を入れるか余分なカンマを消す。");
    return this.fail(`"${ch}" から始まる値は JSON として読めません。`, "文字列なら二重引用符で囲む。");
  }

  private object(path: string): JsonObject {
    const result: JsonObject = {};
    this.pos++;
    this.skipSpace();
    if (this.text[this.pos] === "}") {
      this.pos++;
      return result;
    }
    let commaPos = this.pos;
    for (;;) {
      this.skipSpace();
      if (this.text[this.pos] === "}") this.fail("最後の要素の後ろにカンマがあります。", "末尾のカンマを消す。", commaPos);
      if (this.text[this.pos] !== '"') this.fail("キーは二重引用符で囲んだ文字列で書きます。", 'キーを "..." で囲む。');
      const keyPos = this.pos;
      const key = this.string();
      this.skipSpace();
      if (this.text[this.pos] !== ":") this.fail(`キー "${key}" の後ろに ":" が必要です。`, `キーの後ろに ":" を追加する。`);
      this.pos++;
      const childPath = path === "" ? key : `${path}.${key}`;
      const val = this.value(childPath);
      if (Object.hasOwn(result, key)) {
        this.issues.push({
          severity: "error",
          code: "E_PARSE",
          path: childPath,
          message: `キー "${key}" が 2 回あります（2 回目は ${this.where(keyPos)}）。後の値で上書きされます。`,
          hint: "どちらかの名前を変えるか消す。",
        });
      }
      Object.defineProperty(result, key, { value: val, writable: true, enumerable: true, configurable: true });
      this.skipSpace();
      const next = this.text[this.pos];
      if (next === ",") {
        commaPos = this.pos;
        this.pos++;
      } else if (next === "}") {
        this.pos++;
        return result;
      } else {
        this.fail('オブジェクトの要素の後ろは "," か "}" が必要です。', '要素の間に "," を入れるか "}" で閉じる。');
      }
    }
  }

  private array(path: string): JsonArray {
    const result: JsonArray = [];
    this.pos++;
    this.skipSpace();
    if (this.text[this.pos] === "]") {
      this.pos++;
      return result;
    }
    let commaPos = this.pos;
    for (;;) {
      this.skipSpace();
      if (this.text[this.pos] === "]") this.fail("配列の最後の要素の後ろにカンマがあります。", "末尾のカンマを消す。", commaPos);
      result.push(this.value(`${path}[${result.length}]`));
      this.skipSpace();
      const next = this.text[this.pos];
      if (next === ",") {
        commaPos = this.pos;
        this.pos++;
      } else if (next === "]") {
        this.pos++;
        return result;
      } else {
        this.fail('配列の要素の後ろは "," か "]" が必要です。', '要素の間に "," を入れるか "]" で閉じる。');
      }
    }
  }

  private string(): string {
    const start = this.pos;
    this.pos++;
    let out = "";
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos]!;
      if (ch === '"') {
        this.pos++;
        return out;
      }
      if (ch === "\\") {
        this.pos++;
        const esc = this.text[this.pos];
        if (esc === undefined) this.fail("文字列のエスケープが途中で終わっています。", '文字列を " で閉じる。', start);
        this.pos++;
        switch (esc) {
          case '"': out += '"'; break;
          case "\\": out += "\\"; break;
          case "/": out += "/"; break;
          case "b": out += "\b"; break;
          case "f": out += "\f"; break;
          case "n": out += "\n"; break;
          case "r": out += "\r"; break;
          case "t": out += "\t"; break;
          case "u": {
            const hex = this.text.slice(this.pos, this.pos + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              this.fail(`不正な Unicode エスケープ "\\u${hex}" です。`, "\\u の後ろは 16 進数 4 桁で書く。");
            }
            out += String.fromCharCode(parseInt(hex, 16));
            this.pos += 4;
            break;
          }
          default:
            this.fail(`不正なエスケープ "\\${esc}" です。`, "有効なエスケープ文字を使うか \\\\ と書く。");
        }
      } else if (ch.charCodeAt(0) < 0x20) {
        this.fail("文字列の中に改行や制御文字は直接書けません。", "改行は \\n と書く。", this.pos);
      } else {
        out += ch;
        this.pos++;
      }
    }
    return this.fail("文字列が閉じられていません。", '文字列の末尾に " を追加する。', start);
  }

  private number(): number {
    NUMBER.lastIndex = this.pos;
    const match = NUMBER.exec(this.text);
    if (!match) {
      this.fail("数値の書き方が不正です。", "先頭 0 埋めや小数点だけの数値は書けません。");
    }
    this.pos += match[0].length;
    const val = Number(match[0]);
    if (!Number.isFinite(val)) {
      this.fail(`数値 "${match[0]}" が表現可能な範囲を超えています。`, "有限の数値を書く。");
    }
    return val;
  }
}

export function parseJson(text: string): JsonParseResult {
  const parser = new Parser(text);
  try {
    const value = parser.parse();
    return { value, issues: parser.issues };
  } catch (err) {
    if (err instanceof Abort) {
      return { value: undefined, issues: parser.issues };
    }
    throw err;
  }
}
