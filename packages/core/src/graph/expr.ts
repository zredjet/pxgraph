// 数値式・色式・ランプ生成式のパーサと評価器（SPEC 3.4, 3.5）。
// eval() / new Function() は一切使わない安全な再帰下降パーサ。

import {
  darkenColor,
  generateBridgeRamp,
  generateHueShiftRamp,
  generateOklchRamp,
  lightenColor,
  mixColor,
  parseHexColor,
  saturateColor,
  shiftHueColor,
  withAlphaColor,
} from "./color";
import { hash01, posMod } from "./hash";
import { suggest } from "./suggest";
import type { EvalContext, Rgba } from "./types";

export class ExprError extends Error {
  constructor(
    message: string,
    public readonly hint?: string,
  ) {
    super(message);
  }
}

export interface ExprWarning {
  code: string;
  message: string;
  hint?: string;
}

export interface CompiledNumExpr {
  eval: (ctx: EvalContext) => number;
  usedParams: ReadonlySet<string>;
  usesTime: boolean;
  warnings?: readonly ExprWarning[];
}

export interface CompiledColorExpr {
  eval: (ctx: EvalContext) => Rgba;
  usedParams: ReadonlySet<string>;
  usedPalette: ReadonlySet<string>;
  usesTime: boolean;
  warnings?: readonly ExprWarning[];
}

export interface CompiledRampExpr {
  eval: (ctx: EvalContext) => Rgba[];
  usedParams: ReadonlySet<string>;
  usedPalette: ReadonlySet<string>;
  usesTime: boolean;
  warnings?: readonly ExprWarning[];
}

// ---- トークナイザ ----

type TokenKind = "number" | "ident" | "param" | "palette" | "hex" | "op" | "punct" | "eof";

interface Token {
  kind: TokenKind;
  text: string;
  pos: number;
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < src.length && src[i + 1]! >= "0" && src[i + 1]! <= "9")) {
      const start = i;
      while (i < src.length && src[i]! >= "0" && src[i]! <= "9") i++;
      if (src[i] === ".") {
        i++;
        while (i < src.length && src[i]! >= "0" && src[i]! <= "9") i++;
      }
      tokens.push({ kind: "number", text: src.slice(start, i), pos: start });
      continue;
    }
    if (ch === "$") {
      const start = i;
      i++;
      while (i < src.length && /[a-zA-Z0-9_]/.test(src[i]!)) i++;
      if (i === start + 1) throw new ExprError('"$"" の後ろにパラメータ名がありません。', '"$size" のようにパラメータ名を書く。');
      tokens.push({ kind: "param", text: src.slice(start + 1, i), pos: start });
      continue;
    }
    if (ch === "@") {
      const start = i;
      i++;
      while (i < src.length && /[a-zA-Z0-9_]/.test(src[i]!)) i++;
      if (i === start + 1) throw new ExprError('"@" の後ろにパレット名がありません。', '"@steel" のようにパレット名を書く。');
      tokens.push({ kind: "palette", text: src.slice(start + 1, i), pos: start });
      continue;
    }
    if (ch === "#") {
      const start = i;
      i++;
      while (i < src.length && /[0-9a-fA-F]/.test(src[i]!)) i++;
      tokens.push({ kind: "hex", text: src.slice(start, i), pos: start });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < src.length && /[a-zA-Z0-9_]/.test(src[i]!)) i++;
      tokens.push({ kind: "ident", text: src.slice(start, i), pos: start });
      continue;
    }
    if ("+-*/%".includes(ch)) {
      tokens.push({ kind: "op", text: ch, pos: i });
      i++;
      continue;
    }
    if ("(),[]".includes(ch)) {
      tokens.push({ kind: "punct", text: ch, pos: i });
      i++;
      continue;
    }
    if (ch === '"') {
      throw new ExprError(
        `式の中に使えない文字 '"' があります（位置 ${i + 1}）。`,
        "色式の中で #rrggbb に引用符は不要です。mix(c1, #e6e2d5, 0.2) のように直接書く。",
      );
    }
    throw new ExprError(`式の中に使えない文字 "${ch}" があります（位置 ${i + 1}）。`, "使える演算子は + - * / % と括弧 () です。");
  }
  tokens.push({ kind: "eof", text: "", pos: src.length });
  return tokens;
}

// ---- 数値式パーサ ----

const NUM_VARS = new Set([
  "t",
  "frame",
  "frames",
  "w",
  "h",
  "PI",
  "TAU",
  "dirIndex",
  "dirX",
  "dirY",
  "isDown",
  "isRight",
  "isUp",
  "isLeft",
  "isSide",
]);
const TIME_VARS = new Set(["t", "frame"]);

interface NumFuncSpec {
  minArgs: number;
  maxArgs: number;
  fn: (args: number[]) => number;
}

const NUM_FUNCS: Record<string, NumFuncSpec> = {
  floor: { minArgs: 1, maxArgs: 1, fn: ([a]) => Math.floor(a!) },
  ceil: { minArgs: 1, maxArgs: 1, fn: ([a]) => Math.ceil(a!) },
  round: { minArgs: 1, maxArgs: 1, fn: ([a]) => Math.round(a!) },
  abs: { minArgs: 1, maxArgs: 1, fn: ([a]) => Math.abs(a!) },
  sign: { minArgs: 1, maxArgs: 1, fn: ([a]) => Math.sign(a!) },
  min: { minArgs: 2, maxArgs: 8, fn: (args) => Math.min(...args) },
  max: { minArgs: 2, maxArgs: 8, fn: (args) => Math.max(...args) },
  clamp: { minArgs: 3, maxArgs: 3, fn: ([x, lo, hi]) => Math.max(lo!, Math.min(hi!, x!)) },
  sin: { minArgs: 1, maxArgs: 1, fn: ([a]) => Math.sin(a!) },
  cos: { minArgs: 1, maxArgs: 1, fn: ([a]) => Math.cos(a!) },
  fract: { minArgs: 1, maxArgs: 1, fn: ([a]) => a! - Math.floor(a!) },
  mod: { minArgs: 2, maxArgs: 2, fn: ([a, b]) => (b === 0 ? 0 : posMod(a!, b!)) },
  lerp: { minArgs: 3, maxArgs: 3, fn: ([a, b, t]) => a! + (b! - a!) * t! },
  step: { minArgs: 2, maxArgs: 2, fn: ([edge, x]) => (x! < edge! ? 0 : 1) },
  pingpong: {
    minArgs: 1,
    maxArgs: 1,
    fn: ([x]) => {
      const m = posMod(x!, 2);
      return m <= 1 ? m : 2 - m;
    },
  },
  hash: {
    minArgs: 1,
    maxArgs: 3,
    fn: (args) => hash01(args[0]!, args[1] ?? 0, args[2] ?? 0),
  },
  sqrt: { minArgs: 1, maxArgs: 1, fn: ([a]) => Math.sqrt(Math.max(0, a!)) },
  pow: { minArgs: 2, maxArgs: 2, fn: ([a, b]) => Math.pow(a!, b!) },
  eq: { minArgs: 2, maxArgs: 2, fn: ([a, b]) => (Math.abs(a! - b!) < 1e-9 ? 1 : 0) },
  neq: { minArgs: 2, maxArgs: 2, fn: ([a, b]) => (Math.abs(a! - b!) >= 1e-9 ? 1 : 0) },
  lt: { minArgs: 2, maxArgs: 2, fn: ([a, b]) => (a! < b! ? 1 : 0) },
  lte: { minArgs: 2, maxArgs: 2, fn: ([a, b]) => (a! <= b! ? 1 : 0) },
  gt: { minArgs: 2, maxArgs: 2, fn: ([a, b]) => (a! > b! ? 1 : 0) },
  gte: { minArgs: 2, maxArgs: 2, fn: ([a, b]) => (a! >= b! ? 1 : 0) },
  if: { minArgs: 3, maxArgs: 3, fn: ([cond, tVal, fVal]) => (cond! !== 0 ? tVal! : fVal!) },
  select: {
    minArgs: 2,
    maxArgs: 10,
    fn: (args) => {
      const idx = Math.max(0, Math.min(args.length - 2, Math.round(args[0]!)));
      return args[idx + 1]!;
    },
  },
};

export interface ParamTypeLookup {
  getParamType(name: string): "int" | "number" | "bool" | "vec2" | "color" | undefined;
  allParamNames(): Iterable<string>;
  getVarInfo?(name: string): { usesTime: boolean } | undefined;
  allVarNames?(): Iterable<string>;
  reportWarning?(code: string, path: string, message: string, hint?: string): void;
}

export interface PaletteTypeLookup {
  getPaletteKind(name: string): "color" | "ramp" | undefined;
  getRampLength(name: string): number | undefined;
  allPaletteNames(): Iterable<string>;
}

interface ParsedNum {
  eval: (ctx: EvalContext) => number;
  isConst: boolean;
  constVal?: number;
  isDynamic: boolean;
}

class NumParser {
  private idx = 0;
  readonly usedParams = new Set<string>();
  readonly warnings: ExprWarning[] = [];
  usesTime = false;

  constructor(
    private readonly tokens: Token[],
    private readonly lookup: ParamTypeLookup,
  ) {}

  private peek(): Token {
    return this.tokens[this.idx]!;
  }

  private next(): Token {
    return this.tokens[this.idx++]!;
  }

  parseFull(): (ctx: EvalContext) => number {
    const parsed = this.parseAdd();
    if (this.peek().kind !== "eof") {
      throw new ExprError(`式の後ろに余分なトークン "${this.peek().text}" があります。`, "演算子の抜けや括弧の対応を確認する。");
    }
    return parsed.eval;
  }

  parseExpr(): (ctx: EvalContext) => number {
    return this.parseAdd().eval;
  }

  private parseAdd(): ParsedNum {
    let left = this.parseMul();
    while (this.peek().kind === "op" && (this.peek().text === "+" || this.peek().text === "-")) {
      const op = this.next().text;
      const right = this.parseMul();
      const prev = left;
      const fn = op === "+" ? (ctx: EvalContext) => prev.eval(ctx) + right.eval(ctx) : (ctx: EvalContext) => prev.eval(ctx) - right.eval(ctx);
      const isConst = prev.isConst && right.isConst;
      const constVal = isConst ? (op === "+" ? prev.constVal! + right.constVal! : prev.constVal! - right.constVal!) : undefined;
      left = { eval: fn, isConst, constVal, isDynamic: prev.isDynamic || right.isDynamic };
    }
    return left;
  }

  private parseMul(): ParsedNum {
    let left = this.parseUnary();
    while (this.peek().kind === "op" && (this.peek().text === "*" || this.peek().text === "/" || this.peek().text === "%")) {
      const op = this.next().text;
      const right = this.parseUnary();
      const prev = left;
      if ((op === "/" || op === "%") && right.isConst && right.constVal === 0) {
        this.warnings.push({
          code: "W_EXPR_DIV_ZERO",
          message: `式の中に定数 0 による "${op}" 演算があります（常に 0 になります）。`,
          hint: "除数が 0 にならない式に修正してください。",
        });
      }
      let fn: (ctx: EvalContext) => number;
      if (op === "*") fn = (ctx) => prev.eval(ctx) * right.eval(ctx);
      else if (op === "/")
        fn = (ctx) => {
          const d = right.eval(ctx);
          return d === 0 ? 0 : prev.eval(ctx) / d;
        };
      else
        fn = (ctx) => {
          const d = right.eval(ctx);
          return d === 0 ? 0 : posMod(prev.eval(ctx), d);
        };
      const isConst = prev.isConst && right.isConst;
      const constVal = isConst
        ? op === "*"
          ? prev.constVal! * right.constVal!
          : op === "/"
            ? right.constVal! === 0
              ? 0
              : prev.constVal! / right.constVal!
            : right.constVal! === 0
              ? 0
              : posMod(prev.constVal!, right.constVal!)
        : undefined;
      left = { eval: fn, isConst, constVal, isDynamic: prev.isDynamic || right.isDynamic };
    }
    return left;
  }

  private parseUnary(): ParsedNum {
    if (this.peek().kind === "op" && this.peek().text === "-") {
      this.next();
      const inner = this.parseUnary();
      return {
        eval: (ctx) => -inner.eval(ctx),
        isConst: inner.isConst,
        constVal: inner.isConst ? -inner.constVal! : undefined,
        isDynamic: inner.isDynamic,
      };
    }
    if (this.peek().kind === "op" && this.peek().text === "+") {
      this.next();
      return this.parseUnary();
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ParsedNum {
    const tok = this.peek();
    if (tok.kind === "number") {
      this.next();
      const val = Number(tok.text);
      return { eval: () => val, isConst: true, constVal: val, isDynamic: false };
    }
    if (tok.kind === "param") {
      this.next();
      const varInfo = this.lookup.getVarInfo?.(tok.text);
      if (varInfo) {
        if (varInfo.usesTime) this.usesTime = true;
        this.usedParams.add(`var:${tok.text}`);
        const name = tok.text;
        return { eval: (ctx) => ctx.vars.get(name) ?? 0, isConst: false, isDynamic: true };
      }
      const pType = this.lookup.getParamType(tok.text);
      if (!pType) {
        const allNames = [...this.lookup.allParamNames(), ...(this.lookup.allVarNames ? this.lookup.allVarNames() : [])];
        const cand = suggest(tok.text, allNames);
        throw new ExprError(
          `未定義のパラメータ/変数 "$${tok.text}" を参照しています。`,
          cand ? `"$${cand}" の打ち間違いですか？または params / vars に "${tok.text}" を定義する。` : `params または vars に "${tok.text}" を定義する。`,
        );
      }
      if (pType !== "int" && pType !== "number" && pType !== "bool") {
        throw new ExprError(`パラメータ "$${tok.text}" は ${pType} 型なので数値式には使えません。`, "int、number、または bool 型のパラメータを参照する。");
      }
      this.usedParams.add(tok.text);
      const name = tok.text;
      if (pType === "bool") {
        return { eval: (ctx) => (ctx.params.get(name) ? 1 : 0), isConst: false, isDynamic: true };
      }
      return { eval: (ctx) => ctx.params.get(name) as number, isConst: false, isDynamic: true };
    }
    if (tok.kind === "ident") {
      this.next();
      // 関数呼び出し
      if (this.peek().kind === "punct" && this.peek().text === "(") {
        this.next();
        const spec = NUM_FUNCS[tok.text];
        if (!spec) {
          const cand = suggest(tok.text, Object.keys(NUM_FUNCS));
          throw new ExprError(
            `未知の関数 "${tok.text}()" です。`,
            cand ? `"${cand}" の打ち間違いですか？` : `使える関数: ${Object.keys(NUM_FUNCS).join(", ")}`,
          );
        }
        const args: ParsedNum[] = [];
        if (!(this.peek().kind === "punct" && this.peek().text === ")")) {
          for (;;) {
            args.push(this.parseAdd());
            if (this.peek().kind === "punct" && this.peek().text === ",") {
              this.next();
              continue;
            }
            break;
          }
        }
        if (this.peek().kind !== "punct" || this.peek().text !== ")") {
          throw new ExprError(`関数 "${tok.text}()" の閉じ括弧 ")" がありません。`, '引数の後ろに ")" を追加する。');
        }
        this.next();
        if (args.length < spec.minArgs || args.length > spec.maxArgs) {
          const range = spec.minArgs === spec.maxArgs ? `${spec.minArgs} 個` : `${spec.minArgs}〜${spec.maxArgs} 個`;
          throw new ExprError(`関数 "${tok.text}()" の引数は ${range} 必要です（${args.length} 個指定）。`, `引数を ${range} にそろえる。`);
        }

        // Phase 39: 関数引数の誤記を静的検証
        if (tok.text === "clamp" && args.length === 3) {
          const [xArg, loArg, hiArg] = args as [ParsedNum, ParsedNum, ParsedNum];
          if (xArg.isConst && loArg.isConst && hiArg.isDynamic && xArg.constVal! <= loArg.constVal!) {
            this.warnings.push({
              code: "W_EXPR_CLAMP_ORDER",
              message: `clamp(value, min, max) の引数順が誤っている可能性があります（第 1 引数 ${xArg.constVal} <= 第 2 引数 ${loArg.constVal} で第 3 引数が変数式のため、常に ${loArg.constVal} に固定されます）。`,
              hint: `clamp(変数式, ${Math.min(xArg.constVal!, loArg.constVal!)}, ${Math.max(xArg.constVal!, loArg.constVal!)}) のように第 1 引数へ対象式を置いてください。`,
            });
          } else if (xArg.isConst && loArg.isDynamic && hiArg.isConst && xArg.constVal! < hiArg.constVal!) {
            this.warnings.push({
              code: "W_EXPR_CLAMP_ORDER",
              message: `clamp(value, min, max) の引数順が誤っている可能性があります（clamp(min, value, max) の順に書かれており上限 ${hiArg.constVal} が無効化されています）。`,
              hint: `clamp(変数式, ${xArg.constVal}, ${hiArg.constVal}) のように第 1 引数へ対象式を置いてください。`,
            });
          } else if (loArg.isConst && hiArg.isConst) {
            if (loArg.constVal! > hiArg.constVal!) {
              this.warnings.push({
                code: "W_EXPR_CLAMP_RANGE",
                message: `clamp(value, min, max) の下限 (${loArg.constVal}) が上限 (${hiArg.constVal}) より大きいため、常に ${loArg.constVal} に固定されます。`,
                hint: `min <= max となるよう clamp(value, ${hiArg.constVal}, ${loArg.constVal}) に直してください。`,
              });
            } else if (loArg.constVal === hiArg.constVal) {
              this.warnings.push({
                code: "W_EXPR_CLAMP_RANGE",
                message: `clamp(value, min, max) の下限と上限が同値 (${loArg.constVal}) のため常に定数になります。`,
                hint: "下限と上限の範囲指定を見直すか、定数リテラルに置き換えてください。",
              });
            }
          }
        } else if (tok.text === "lerp" && args.length === 3) {
          const tArg = args[2]!;
          if (tArg.isConst && (!Number.isFinite(tArg.constVal!) || tArg.constVal! < 0 || tArg.constVal! > 1)) {
            this.warnings.push({
              code: "W_EXPR_LERP_RANGE",
              message: `lerp(a, b, t) の第 3 引数（補間係数 ${tArg.constVal}）が 0〜1 の範囲外です。`,
              hint: "lerp(始点, 終点, 補間係数 t) の引数順が入れ替わっていないか確認してください。",
            });
          }
        } else if (tok.text === "mod" && args.length === 2) {
          const dArg = args[1]!;
          if (dArg.isConst && dArg.constVal === 0) {
            this.warnings.push({
              code: "W_EXPR_DIV_ZERO",
              message: '式の中に定数 0 による "mod" 演算があります（常に 0 になります）。',
              hint: "除数が 0 にならない式に修正してください。",
            });
          }
        }

        const evalFns = args.map((a) => a.eval);
        // 静的定数条件の if(cond, a, b) は選択分岐の定数性・動的性を折りたたむ
        if (tok.text === "if" && args.length === 3 && args[0]!.isConst) {
          const chosen = args[0]!.constVal! !== 0 ? args[1]! : args[2]!;
          return {
            eval: chosen.eval,
            isConst: chosen.isConst,
            constVal: chosen.constVal,
            isDynamic: chosen.isDynamic,
          };
        }
        const isConst = args.every((a) => a.isConst);
        const constVal = isConst ? spec.fn(args.map((a) => a.constVal!)) : undefined;
        const isDynamic = args.some((a) => a.isDynamic);
        return {
          eval: (ctx) => spec.fn(evalFns.map((a) => a(ctx))),
          isConst,
          constVal,
          isDynamic,
        };
      }
      // 変数・定数
      if (!NUM_VARS.has(tok.text)) {
        const cand = suggest(tok.text, NUM_VARS);
        const paramCand = suggest(tok.text, this.lookup.allParamNames());
        const hint = paramCand
          ? `params の "$${paramCand}" を参照したい場合は先頭に "$" を付ける。`
          : cand
            ? `"${cand}" の打ち間違いですか？`
            : `使える変数・定数: ${[...NUM_VARS].join(", ")}`;
        throw new ExprError(`未知の変数 "${tok.text}" です。`, hint);
      }
      if (TIME_VARS.has(tok.text)) this.usesTime = true;
      switch (tok.text) {
        case "t": return { eval: (ctx) => ctx.t, isConst: false, isDynamic: true };
        case "frame": return { eval: (ctx) => ctx.frame, isConst: false, isDynamic: true };
        case "frames": return { eval: (ctx) => ctx.frames, isConst: false, isDynamic: true };
        case "w": return { eval: (ctx) => ctx.w, isConst: false, isDynamic: true };
        case "h": return { eval: (ctx) => ctx.h, isConst: false, isDynamic: true };
        case "PI": return { eval: () => Math.PI, isConst: true, constVal: Math.PI, isDynamic: false };
        case "TAU": return { eval: () => Math.PI * 2, isConst: true, constVal: Math.PI * 2, isDynamic: false };
        case "dirIndex": return { eval: (ctx) => (ctx.direction === "right" ? 1 : ctx.direction === "up" ? 2 : ctx.direction === "left" ? 3 : 0), isConst: false, isDynamic: true };
        case "dirX": return { eval: (ctx) => (ctx.direction === "right" ? 1 : ctx.direction === "left" ? -1 : 0), isConst: false, isDynamic: true };
        case "dirY": return { eval: (ctx) => (ctx.direction === "up" ? -1 : ctx.direction === "right" || ctx.direction === "left" ? 0 : 1), isConst: false, isDynamic: true };
        case "isDown": return { eval: (ctx) => (!ctx.direction || ctx.direction === "down" ? 1 : 0), isConst: false, isDynamic: true };
        case "isRight": return { eval: (ctx) => (ctx.direction === "right" ? 1 : 0), isConst: false, isDynamic: true };
        case "isUp": return { eval: (ctx) => (ctx.direction === "up" ? 1 : 0), isConst: false, isDynamic: true };
        case "isLeft": return { eval: (ctx) => (ctx.direction === "left" ? 1 : 0), isConst: false, isDynamic: true };
        case "isSide": return { eval: (ctx) => (ctx.direction === "right" || ctx.direction === "left" ? 1 : 0), isConst: false, isDynamic: true };
      }
    }
    if (tok.kind === "punct" && tok.text === "(") {
      this.next();
      const inner = this.parseAdd();
      if (this.peek().kind !== "punct" || this.peek().text !== ")") {
        throw new ExprError('閉じ括弧 ")" がありません。', '括弧を ")" で閉じる。');
      }
      this.next();
      return inner;
    }
    throw new ExprError(`式の中で予期しないトークン "${tok.text || "終端"}" がありました。`, "数値・変数・関数呼び出しを正しく書く。");
  }
}

export function compileNumExpr(src: string, lookup: ParamTypeLookup, allowTime: boolean): CompiledNumExpr {
  const tokens = tokenize(src);
  const parser = new NumParser(tokens, lookup);
  const fn = parser.parseFull();
  if (!allowTime && parser.usesTime) {
    throw new ExprError("この場所の式では時間変数（t / frame）は使えません。", "定数または $params だけの式にする。");
  }
  return {
    eval: fn,
    usedParams: parser.usedParams,
    usesTime: parser.usesTime,
    ...(parser.warnings.length > 0 ? { warnings: parser.warnings } : {}),
  };
}

// ---- 色式・ランプ式パーサ ----

const COLOR_FUNCS = ["darken", "lighten", "hue", "saturate", "mix", "alpha"] as const;

class ColorParser {
  private idx = 0;
  readonly usedParams = new Set<string>();
  readonly usedPalette = new Set<string>();
  readonly warnings: ExprWarning[] = [];
  usesTime = false;

  constructor(
    private readonly tokens: Token[],
    private readonly paramLookup: ParamTypeLookup,
    private readonly paletteLookup: PaletteTypeLookup | null,
  ) {}

  private peek(): Token {
    return this.tokens[this.idx]!;
  }

  private next(): Token {
    return this.tokens[this.idx++]!;
  }

  private parseSubNum(allowTime: boolean): (ctx: EvalContext) => number {
    // カンマまたは閉じ括弧までの数値部分式を切り出す
    const sub: Token[] = [];
    let depth = 0;
    while (this.peek().kind !== "eof") {
      const t = this.peek();
      if (t.kind === "punct" && t.text === "(") depth++;
      else if (t.kind === "punct" && t.text === ")") {
        if (depth === 0) break;
        depth--;
      } else if (t.kind === "punct" && t.text === "," && depth === 0) {
        break;
      }
      sub.push(this.next());
    }
    sub.push({ kind: "eof", text: "", pos: this.peek().pos });
    const np = new NumParser(sub, this.paramLookup);
    const fn = np.parseFull();
    for (const p of np.usedParams) this.usedParams.add(p);
    for (const w of np.warnings) this.warnings.push(w);
    if (np.usesTime) {
      if (!allowTime) throw new ExprError("この場所の色式では時間変数（t / frame）は使えません。", "定数または $params だけを使う。");
      this.usesTime = true;
    }
    return fn;
  }

  parseColorFull(allowTime: boolean): (ctx: EvalContext) => Rgba {
    const fn = this.parseColor(allowTime);
    if (this.peek().kind !== "eof") {
      throw new ExprError(`色式の後ろに余分な文字 "${this.peek().text}" があります。`, "括弧の対応やスペルを確認する。");
    }
    return fn;
  }

  parseRampFull(allowTime: boolean): (ctx: EvalContext) => Rgba[] {
    const tok = this.peek();
    if (tok.kind !== "ident" || (tok.text !== "ramp" && tok.text !== "oklchRamp" && tok.text !== "bridgeRamp")) {
      throw new ExprError(
        `ランプ式は ramp(...) / oklchRamp(...) / bridgeRamp(...) の形式で書きます（"${tok.text}" は使えません）。`,
        '"ramp($color, 4)" / "oklchRamp($color, 4)" / "bridgeRamp($color, 4, #1e1c3a, #fff0bc)" のように書く。',
      );
    }
    const fnLabel = tok.text;
    this.next();
    if (this.peek().kind !== "punct" || this.peek().text !== "(") {
      throw new ExprError(`${fnLabel} の後ろに "(" が必要です。`, `"${fnLabel}($color, 4)" のように書く。`);
    }
    this.next();
    const baseFn = this.parseColor(allowTime);
    if (this.peek().kind !== "punct" || this.peek().text !== ",") {
      throw new ExprError(`${fnLabel}() には第 2 引数（段数 2〜8）が必要です。`, `"${fnLabel}($color, 4)" のように書く。`);
    }
    this.next();
    const countFn = this.parseSubNum(allowTime);

    if (fnLabel === "bridgeRamp") {
      if (this.peek().kind !== "punct" || this.peek().text !== ",") {
        throw new ExprError(
          `bridgeRamp() には第 3 引数（共通影アンカー色）が必要です。`,
          '"bridgeRamp($color, 4, #1e1c3a, #fff0bc)" のように書く。',
        );
      }
      this.next();
      const shadowColFn = this.parseColor(allowTime);
      let lightColFn: ((ctx: EvalContext) => Rgba) | undefined;
      let darkLFn: ((ctx: EvalContext) => number) | undefined;
      let lightLFn: ((ctx: EvalContext) => number) | undefined;
      if (this.peek().kind === "punct" && this.peek().text === ",") {
        this.next();
        lightColFn = this.parseColor(allowTime);
        if (this.peek().kind === "punct" && this.peek().text === ",") {
          this.next();
          darkLFn = this.parseSubNum(allowTime);
          if (this.peek().kind === "punct" && this.peek().text === ",") {
            this.next();
            lightLFn = this.parseSubNum(allowTime);
          }
        }
      }
      if (this.peek().kind !== "punct" || this.peek().text !== ")") {
        throw new ExprError(`bridgeRamp() の閉じ括弧 ")" がありません。`, '引数の後ろを ")" で閉じる。');
      }
      this.next();
      if (this.peek().kind !== "eof") {
        throw new ExprError(`bridgeRamp() の後ろに余分な文字 "${this.peek().text}" があります。`, "余分な文字を消す。");
      }
      const defaultLight: Rgba = [255, 242, 200, 255];
      return (ctx) => {
        const base = baseFn(ctx);
        const count = Math.round(countFn(ctx));
        if (count < 2 || count > 8) {
          throw new ExprError(`bridgeRamp() の段数は 2〜8 の整数です（${count}）。`, "2〜8 の値を指定する。");
        }
        return generateBridgeRamp(
          base,
          count,
          shadowColFn(ctx),
          lightColFn ? lightColFn(ctx) : defaultLight,
          darkLFn ? darkLFn(ctx) : undefined,
          lightLFn ? lightLFn(ctx) : undefined,
        );
      };
    }

    const useOklch = fnLabel === "oklchRamp";
    let shadowFn: ((ctx: EvalContext) => number) | undefined;
    let lightFn: ((ctx: EvalContext) => number) | undefined;
    let darkLFn: ((ctx: EvalContext) => number) | undefined;
    let lightLFn: ((ctx: EvalContext) => number) | undefined;
    if (this.peek().kind === "punct" && this.peek().text === ",") {
      this.next();
      shadowFn = this.parseSubNum(allowTime);
      if (this.peek().kind === "punct" && this.peek().text === ",") {
        this.next();
        lightFn = this.parseSubNum(allowTime);
        if (this.peek().kind === "punct" && this.peek().text === ",") {
          this.next();
          darkLFn = this.parseSubNum(allowTime);
          if (this.peek().kind === "punct" && this.peek().text === ",") {
            this.next();
            lightLFn = this.parseSubNum(allowTime);
          }
        }
      }
    }
    if (this.peek().kind !== "punct" || this.peek().text !== ")") {
      throw new ExprError(`${fnLabel}() の閉じ括弧 ")" がありません。`, '引数の後ろを ")" で閉じる。');
    }
    this.next();
    if (this.peek().kind !== "eof") {
      throw new ExprError(`${fnLabel}() の後ろに余分な文字 "${this.peek().text}" があります。`, "余分な文字を消す。");
    }
    return (ctx) => {
      const base = baseFn(ctx);
      const count = Math.round(countFn(ctx));
      if (count < 2 || count > 8) {
        throw new ExprError(`${fnLabel}() の段数は 2〜8 の整数です（${count}）。`, "2〜8 の値を指定する。");
      }
      const gen = useOklch ? generateOklchRamp : generateHueShiftRamp;
      return gen(
        base,
        count,
        shadowFn ? shadowFn(ctx) : undefined,
        lightFn ? lightFn(ctx) : undefined,
        darkLFn ? darkLFn(ctx) : undefined,
        lightLFn ? lightLFn(ctx) : undefined,
      );
    };
  }

  private parseColor(allowTime: boolean): (ctx: EvalContext) => Rgba {
    const tok = this.peek();
    if (tok.kind === "hex") {
      this.next();
      const parsed = parseHexColor(tok.text);
      if (!parsed) {
        throw new ExprError(`不正な色コード "${tok.text}" です。`, "#rgb、#rgba、#rrggbb、#rrggbbaa のいずれかで書く。");
      }
      return () => parsed;
    }
    if (tok.kind === "ident" && tok.text === "transparent") {
      this.next();
      return () => [0, 0, 0, 0];
    }
    if (tok.kind === "param") {
      this.next();
      const pType = this.paramLookup.getParamType(tok.text);
      if (!pType) {
        const cand = suggest(tok.text, this.paramLookup.allParamNames());
        throw new ExprError(
          `未定義のパラメータ "$${tok.text}" を参照しています。`,
          cand ? `"$${cand}" の打ち間違いですか？` : `params に "${tok.text}" を定義する。`,
        );
      }
      if (pType !== "color") {
        throw new ExprError(`パラメータ "$${tok.text}" は ${pType} 型なので色として使えません。`, "color 型のパラメータを参照する。");
      }
      this.usedParams.add(tok.text);
      const name = tok.text;
      return (ctx) => ctx.params.get(name) as Rgba;
    }
    if (tok.kind === "palette") {
      this.next();
      if (!this.paletteLookup) {
        throw new ExprError(`palette 定義の中で "@${tok.text}" は参照できません。`, "palette 内では #rrggbb か $params を使う。");
      }
      const kind = this.paletteLookup.getPaletteKind(tok.text);
      if (!kind) {
        const cand = suggest(tok.text, this.paletteLookup.allPaletteNames());
        throw new ExprError(
          `未定義のパレット "@${tok.text}" を参照しています。`,
          cand ? `"@${cand}" の打ち間違いですか？` : `palette に "${tok.text}" を定義する。`,
        );
      }
      this.usedPalette.add(tok.text);
      const palName = tok.text;
      if (this.peek().kind === "punct" && this.peek().text === "[") {
        if (kind !== "ramp") {
          throw new ExprError(`"@${palName}" は単色なのでインデックス [i] は付けられません。`, `"@${palName}" と書く。`);
        }
        this.next();
        let neg = false;
        if (this.peek().kind === "op" && this.peek().text === "-") {
          neg = true;
          this.next();
        }
        if (this.peek().kind !== "number" || !/^\d+$/.test(this.peek().text)) {
          throw new ExprError(`"@${palName}[...]" のインデックスは整数で書きます。`, `"@${palName}[0]" や "@${palName}[-1]" のように書く。`);
        }
        const rawIdx = (neg ? -1 : 1) * Number(this.next().text);
        if (this.peek().kind !== "punct" || this.peek().text !== "]") {
          throw new ExprError(`"@${palName}[${rawIdx}" の後ろに "]" がありません。`, '"]" で閉じる。');
        }
        this.next();
        const len = this.paletteLookup.getRampLength(palName)!;
        const resolvedIdx = rawIdx < 0 ? len + rawIdx : rawIdx;
        if (resolvedIdx < 0 || resolvedIdx >= len) {
          throw new ExprError(
            `"@${palName}[${rawIdx}]" はランプの長さ ${len} の範囲外です。`,
            `0〜${len - 1}（または -${len}〜-1）を指定する。`,
          );
        }
        return (ctx) => ctx.palette.ramps.get(palName)!.colors[resolvedIdx]!;
      }
      if (kind === "ramp") {
        throw new ExprError(
          `"@${palName}" はランプ（配列）なので単色の場所にはそのまま書けません。`,
          `"@${palName}[2]" のように色番号を指定するか、ramp パラメータへ書く。`,
        );
      }
      return (ctx) => ctx.palette.colors.get(palName)!;
    }
    if (tok.kind === "ident") {
      const fnName = this.next().text;
      if (this.peek().kind !== "punct" || this.peek().text !== "(") {
        const hint = fnName === "transparent"
          ? '"transparent" を使う。'
          : `色は #rrggbb、@パレット名、$パラメータ名、または色式（${COLOR_FUNCS.join(", ")}）で書く。`;
        throw new ExprError(`不正な色指定 "${fnName}" です。`, hint);
      }
      this.next();
      if (fnName === "mix") {
        const c1 = this.parseColor(allowTime);
        if (this.peek().kind !== "punct" || this.peek().text !== ",") {
          throw new ExprError("mix() は 3 引数 mix(色1, 色2, 割合) です。", "カンマで 3 つの引数を区切る。");
        }
        this.next();
        const c2 = this.parseColor(allowTime);
        if (this.peek().kind !== "punct" || this.peek().text !== ",") {
          throw new ExprError("mix() は 3 引数 mix(色1, 色2, 割合) です。", "第 3 引数（0〜1 の割合）を追加する。");
        }
        this.next();
        const ratio = this.parseSubNum(allowTime);
        if (this.peek().kind !== "punct" || this.peek().text !== ")") {
          throw new ExprError('mix() の閉じ括弧 ")" がありません。', '")" で閉じる。');
        }
        this.next();
        return (ctx) => mixColor(c1(ctx), c2(ctx), ratio(ctx));
      }
      if (fnName === "darken" || fnName === "lighten" || fnName === "hue" || fnName === "saturate" || fnName === "alpha") {
        const c = this.parseColor(allowTime);
        if (this.peek().kind !== "punct" || this.peek().text !== ",") {
          throw new ExprError(`${fnName}() は 2 引数 ${fnName}(色, 数値) です。`, "カンマと第 2 引数を追加する。");
        }
        this.next();
        const arg = this.parseSubNum(allowTime);
        if (this.peek().kind !== "punct" || this.peek().text !== ")") {
          throw new ExprError(`${fnName}() の閉じ括弧 ")" がありません。`, '")" で閉じる。');
        }
        this.next();
        switch (fnName) {
          case "darken": return (ctx) => darkenColor(c(ctx), arg(ctx));
          case "lighten": return (ctx) => lightenColor(c(ctx), arg(ctx));
          case "hue": return (ctx) => shiftHueColor(c(ctx), arg(ctx));
          case "saturate": return (ctx) => saturateColor(c(ctx), arg(ctx));
          case "alpha": return (ctx) => withAlphaColor(c(ctx), arg(ctx));
        }
      }
      const cand = suggest(fnName, COLOR_FUNCS);
      throw new ExprError(
        `未知の色関数 "${fnName}()" です。`,
        cand ? `"${cand}" の打ち間違いですか？` : `使える色関数: ${COLOR_FUNCS.join(", ")}`,
      );
    }
    throw new ExprError(`色の指定として読めないトークン "${tok.text || "終端"}" があります。`, "#rrggbb、@名前、$名前、または darken(...) 等で書く。");
  }
}

export function compileColorExpr(
  src: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup | null,
  allowTime: boolean,
): CompiledColorExpr {
  const tokens = tokenize(src);
  const parser = new ColorParser(tokens, paramLookup, paletteLookup);
  const fn = parser.parseColorFull(allowTime);
  return {
    eval: fn,
    usedParams: parser.usedParams,
    usedPalette: parser.usedPalette,
    usesTime: parser.usesTime,
    ...(parser.warnings.length > 0 ? { warnings: parser.warnings } : {}),
  };
}

export function compileRampExpr(
  src: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup | null,
  allowTime: boolean,
): CompiledRampExpr {
  const tokens = tokenize(src);
  const parser = new ColorParser(tokens, paramLookup, paletteLookup);
  const fn = parser.parseRampFull(allowTime);
  return {
    eval: fn,
    usedParams: parser.usedParams,
    usedPalette: parser.usedPalette,
    usesTime: parser.usesTime,
    ...(parser.warnings.length > 0 ? { warnings: parser.warnings } : {}),
  };
}
