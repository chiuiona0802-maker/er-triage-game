/**
 * 迷你 Python 直譯器（純 JavaScript，完全離線）
 *
 * 給「病患 C：給藥模組遭竄改」用：參賽者可以直接修改程式碼並執行，看終端機輸出。
 * 只支援這類題目會用到的 Python 子集合：
 *   - 整數、小數、字串、True / False / None、串列 [...]、字典 {...}、tuple
 *   - 變數指定（含 +=、-=、*=、/=、a[i] = x）
 *   - def / return、if / elif / else、for ... in ...（含 a, b 拆解）、while、break、continue、pass
 *   - 運算：+ - * / // % **、比較（可連寫）、in / not in、is / is not、and / or / not
 *   - 內建函式：print int float str round len range abs min max sum sorted list bool
 *   - 字典 .items() .keys() .values() .get()；串列 .append() .pop()；字串 .upper() .lower() .strip() .split() .join() .replace()
 * 錯誤訊息模仿 Python（NameError、TypeError、SyntaxError、IndentationError…），並標出行號。
 * 為了避免無窮迴圈把網頁卡死，執行步數有上限。
 *
 * 這個模組不碰畫面，可以用 node --test 測試。
 */

const MAX_STEPS = 200000;
const MAX_OUTPUT_LINES = 500;

/** Python 的錯誤（例如 NameError），line 是發生錯誤的行號 */
export class PyError extends Error {
  constructor(type, message, line) {
    super(`${type}: ${message}`);
    this.pyType = type;
    this.pyMessage = message;
    this.line = line;
  }
}

// ---------------------------------------------------------------------------
// 值
// ---------------------------------------------------------------------------

/** Python 的小數（JS 的 number 一律當整數，小數另外包一層，這樣 str(480.0) 才會印出 480.0） */
export class PyFloat {
  constructor(v) {
    this.v = v;
  }
}

class PyFunction {
  constructor(name, params, body, closure) {
    Object.assign(this, { name, params, body, closure });
  }
}

class Builtin {
  constructor(name, fn) {
    this.name = name;
    this.fn = fn;
  }
}

const isFloat = (x) => x instanceof PyFloat;
const isInt = (x) => typeof x === 'number';
const isNumeric = (x) => isInt(x) || isFloat(x) || typeof x === 'boolean';
const num = (x) => (isFloat(x) ? x.v : typeof x === 'boolean' ? +x : x);
const mk = (v, float) => (float ? new PyFloat(v) : v);
const tuple = (items) => {
  items.__tuple = true;
  return items;
};

function typeName(x) {
  if (x === null || x === undefined) return 'NoneType';
  if (typeof x === 'boolean') return 'bool';
  if (isInt(x)) return 'int';
  if (isFloat(x)) return 'float';
  if (typeof x === 'string') return 'str';
  if (Array.isArray(x)) return x.__tuple ? 'tuple' : 'list';
  if (x instanceof Map) return 'dict';
  if (x instanceof PyFunction || x instanceof Builtin) return 'function';
  return 'object';
}

function floatRepr(v) {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  if (Number.isInteger(v) && Math.abs(v) < 1e16) return v.toFixed(1);
  return String(v).replace(/e([+-])(\d)$/, 'e$10$2');
}

/** 和 Python 的 repr() 一樣（字串會加引號） */
export function pyRepr(x) {
  if (typeof x === 'string') return `'${x.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return pyStr(x);
}

/** 和 Python 的 str() 一樣 */
export function pyStr(x) {
  if (x === null || x === undefined) return 'None';
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (isInt(x)) return String(x);
  if (isFloat(x)) return floatRepr(x.v);
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) {
    const inner = x.map(pyRepr).join(', ');
    return x.__tuple ? `(${inner}${x.length === 1 ? ',' : ''})` : `[${inner}]`;
  }
  if (x instanceof Map) return `{${[...x].map(([k, v]) => `${pyRepr(k)}: ${pyRepr(v)}`).join(', ')}}`;
  if (x instanceof PyFunction) return `<function ${x.name}>`;
  if (x instanceof Builtin) return `<built-in function ${x.name}>`;
  return String(x);
}

function truthy(x) {
  if (x === null || x === undefined) return false;
  if (typeof x === 'boolean') return x;
  if (isNumeric(x)) return num(x) !== 0;
  if (typeof x === 'string' || Array.isArray(x)) return x.length > 0;
  if (x instanceof Map) return x.size > 0;
  return true;
}

function pyEq(a, b) {
  if (isNumeric(a) && isNumeric(b)) return num(a) === num(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => pyEq(v, b[i]));
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !pyEq(v, b.get(k))) return false;
    return true;
  }
  return a === b || (a == null && b == null);
}

/** 字典的鍵：1、1.0、True 在 Python 是同一個鍵 */
function dictKey(k, line) {
  if (isNumeric(k)) return num(k);
  if (typeof k === 'string' || k === null) return k;
  throw new PyError('TypeError', `unhashable type: '${typeName(k)}'`, line);
}

function contains(container, item, line) {
  if (Array.isArray(container)) return container.some((v) => pyEq(v, item));
  if (container instanceof Map) return container.has(dictKey(item, line));
  if (typeof container === 'string') {
    if (typeof item !== 'string') throw new PyError('TypeError', `'in <string>' requires string as left operand, not ${typeName(item)}`, line);
    return container.includes(item);
  }
  throw new PyError('TypeError', `argument of type '${typeName(container)}' is not iterable`, line);
}

function compare(op, a, b, line) {
  switch (op) {
    case '==': return pyEq(a, b);
    case '!=': return !pyEq(a, b);
    case 'in': return contains(b, a, line);
    case 'not in': return !contains(b, a, line);
    case 'is': return a === b || (a == null && b == null);
    case 'is not': return !(a === b || (a == null && b == null));
    default: break;
  }
  let x;
  let y;
  if (isNumeric(a) && isNumeric(b)) [x, y] = [num(a), num(b)];
  else if (typeof a === 'string' && typeof b === 'string') [x, y] = [a, b];
  else throw new PyError('TypeError', `'${op}' not supported between instances of '${typeName(a)}' and '${typeName(b)}'`, line);
  return op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y;
}

function binop(op, a, b, line) {
  if (op === '+') {
    if (typeof a === 'string' && typeof b === 'string') return a + b;
    if (typeof a === 'string') throw new PyError('TypeError', `can only concatenate str (not "${typeName(b)}") to str`, line);
    if (Array.isArray(a) && Array.isArray(b) && !!a.__tuple === !!b.__tuple) {
      const r = [...a, ...b];
      return a.__tuple ? tuple(r) : r;
    }
  }
  if (op === '*') {
    if (typeof a === 'string' && isInt(b)) return a.repeat(Math.max(0, b));
    if (isInt(a) && typeof b === 'string') return b.repeat(Math.max(0, a));
  }
  if (op === '%' && typeof a === 'string') throw new PyError('TypeError', '這個版本不支援 % 字串格式化，請改用 + 和 str()', line);
  if (isNumeric(a) && isNumeric(b)) {
    const float = isFloat(a) || isFloat(b);
    const x = num(a);
    const y = num(b);
    switch (op) {
      case '+': return mk(x + y, float);
      case '-': return mk(x - y, float);
      case '*': return mk(x * y, float);
      case '/':
        if (y === 0) throw new PyError('ZeroDivisionError', 'division by zero', line);
        return new PyFloat(x / y);
      case '//':
        if (y === 0) throw new PyError('ZeroDivisionError', 'integer division or modulo by zero', line);
        return mk(Math.floor(x / y), float);
      case '%':
        if (y === 0) throw new PyError('ZeroDivisionError', 'integer modulo by zero', line);
        return mk(((x % y) + y) % y, float);
      case '**': return mk(x ** y, float || y < 0);
      default: break;
    }
  }
  throw new PyError('TypeError', `unsupported operand type(s) for ${op}: '${typeName(a)}' and '${typeName(b)}'`, line);
}

/** Python 3 的 round()：剛好 .5 時取偶數（銀行家捨入） */
function bankersRound(v) {
  const f = Math.floor(v);
  const d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

function iterate(x, line) {
  if (Array.isArray(x)) return [...x];
  if (typeof x === 'string') return [...x];
  if (x instanceof Map) return [...x.keys()];
  throw new PyError('TypeError', `'${typeName(x)}' object is not iterable`, line);
}

// ---------------------------------------------------------------------------
// 斷詞
// ---------------------------------------------------------------------------

const OPS = ['**=', '//=', '**', '//', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '(', ')', '[', ']', '{', '}', ',', ':', '.', '+', '-', '*', '/', '%', '<', '>', '='];
const NAME_START = /[A-Za-z_一-鿿]/;
const NAME_REST = /^[A-Za-z_一-鿿][A-Za-z0-9_一-鿿]*/;

function tokenizeLine(text, line) {
  const toks = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\r') {
      i++;
      continue;
    }
    if (c === '#') break;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const m = /^(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?/.exec(text.slice(i));
      const s = m[0];
      toks.push({ type: /[.eE]/.test(s) ? 'float' : 'int', value: Number(s), line });
      i += s.length;
      continue;
    }
    if (NAME_START.test(c)) {
      const s = NAME_REST.exec(text.slice(i))[0];
      toks.push({ type: 'name', value: s, line });
      i += s.length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < text.length && text[j] !== c) {
        if (text[j] === '\\' && j + 1 < text.length) {
          const n = text[j + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          j += 2;
        } else {
          s += text[j];
          j++;
        }
      }
      if (j >= text.length) throw new PyError('SyntaxError', 'unterminated string literal（字串少了結尾的引號）', line);
      toks.push({ type: 'str', value: s, line });
      i = j + 1;
      continue;
    }
    const op = OPS.find((o) => text.startsWith(o, i));
    if (op) {
      toks.push({ type: 'op', value: op, line });
      i += op.length;
      continue;
    }
    const hint = /[（）［］｛｝，：＝＋－＊／＂＇“”‘’]/.test(c) ? '（可能是打成全形符號了）' : '';
    throw new PyError('SyntaxError', `invalid character '${c}'${hint}`, line);
  }
  return toks;
}

/** 把程式切成「邏輯行」：括號沒關的時候，下一行接在同一行 */
function logicalLines(src) {
  const physical = src.replace(/\t/g, '    ').split('\n');
  const result = [];
  let current = null;
  let depth = 0;
  physical.forEach((text, idx) => {
    const line = idx + 1;
    const toks = tokenizeLine(text, line);
    if (!current) {
      if (toks.length === 0) return;
      current = { indent: text.length - text.trimStart().length, line, tokens: [] };
    }
    for (const t of toks) {
      if (t.type === 'op' && '([{'.includes(t.value)) depth++;
      if (t.type === 'op' && ')]}'.includes(t.value)) depth--;
      if (depth < 0) throw new PyError('SyntaxError', `unmatched '${t.value}'`, line);
      current.tokens.push(t);
    }
    if (depth === 0 && current.tokens.length) {
      result.push(current);
      current = null;
    }
  });
  if (current && depth > 0) throw new PyError('SyntaxError', "'(' was never closed（括號沒有關起來）", current.line);
  return result;
}

// ---------------------------------------------------------------------------
// 運算式剖析（產生「求值函式」）
// ---------------------------------------------------------------------------

class ExprParser {
  constructor(tokens, line) {
    this.t = tokens;
    this.i = 0;
    this.line = line;
  }

  peek(offset = 0) {
    return this.t[this.i + offset];
  }

  isOp(v, offset = 0) {
    const t = this.peek(offset);
    return t && t.type === 'op' && t.value === v;
  }

  isName(v, offset = 0) {
    const t = this.peek(offset);
    return t && t.type === 'name' && t.value === v;
  }

  expectOp(v) {
    if (!this.isOp(v)) {
      const t = this.peek();
      throw new PyError('SyntaxError', t ? `expected '${v}'，但看到 '${t.value}'` : `expected '${v}'（這一行好像沒寫完）`, t?.line ?? this.line);
    }
    this.i++;
  }

  done() {
    return this.i >= this.t.length;
  }

  ensureDone() {
    if (!this.done()) {
      const t = this.peek();
      throw new PyError('SyntaxError', `invalid syntax（多出來的 '${t.value}'）`, t.line);
    }
  }

  /** 逗號分隔的運算式；有逗號就變 tuple */
  exprList() {
    const first = this.expr();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.isOp(',')) {
      this.i++;
      if (this.done() || this.isOp(')') || this.isOp(':') || this.isOp('=')) break;
      items.push(this.expr());
    }
    return (env) => tuple(items.map((f) => f(env)));
  }

  expr() {
    return this.or();
  }

  or() {
    let left = this.and();
    while (this.isName('or')) {
      this.i++;
      const l = left;
      const r = this.and();
      left = (env) => {
        const v = l(env);
        return truthy(v) ? v : r(env);
      };
    }
    return left;
  }

  and() {
    let left = this.not();
    while (this.isName('and')) {
      this.i++;
      const l = left;
      const r = this.not();
      left = (env) => {
        const v = l(env);
        return truthy(v) ? r(env) : v;
      };
    }
    return left;
  }

  not() {
    if (this.isName('not')) {
      this.i++;
      const v = this.not();
      return (env) => !truthy(v(env));
    }
    return this.comparison();
  }

  comparison() {
    const first = this.arith();
    const ops = [];
    const rights = [];
    for (;;) {
      let op = null;
      const t = this.peek();
      if (t?.type === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(t.value)) {
        op = t.value;
        this.i++;
      } else if (this.isName('in')) {
        op = 'in';
        this.i++;
      } else if (this.isName('not') && this.isName('in', 1)) {
        op = 'not in';
        this.i += 2;
      } else if (this.isName('is')) {
        this.i++;
        op = 'is';
        if (this.isName('not')) {
          this.i++;
          op = 'is not';
        }
      }
      if (!op) break;
      ops.push({ op, line: t.line });
      rights.push(this.arith());
    }
    if (!ops.length) return first;
    return (env) => {
      let left = first(env);
      for (let k = 0; k < ops.length; k++) {
        const right = rights[k](env);
        if (!compare(ops[k].op, left, right, ops[k].line)) return false;
        left = right;
      }
      return true;
    };
  }

  arith() {
    let left = this.term();
    while (this.isOp('+') || this.isOp('-')) {
      const { value: op, line } = this.t[this.i++];
      const l = left;
      const r = this.term();
      left = (env) => binop(op, l(env), r(env), line);
    }
    return left;
  }

  term() {
    let left = this.unary();
    while (['*', '/', '//', '%'].some((o) => this.isOp(o))) {
      const { value: op, line } = this.t[this.i++];
      const l = left;
      const r = this.unary();
      left = (env) => binop(op, l(env), r(env), line);
    }
    return left;
  }

  unary() {
    if (this.isOp('-') || this.isOp('+')) {
      const { value: op, line } = this.t[this.i++];
      const v = this.unary();
      return (env) => {
        const x = v(env);
        if (!isNumeric(x)) throw new PyError('TypeError', `bad operand type for unary ${op}: '${typeName(x)}'`, line);
        return op === '-' ? mk(-num(x), isFloat(x)) : mk(num(x), isFloat(x));
      };
    }
    return this.power();
  }

  power() {
    const base = this.postfix();
    if (this.isOp('**')) {
      const { line } = this.t[this.i++];
      const exp = this.unary();
      return (env) => binop('**', base(env), exp(env), line);
    }
    return base;
  }

  postfix() {
    let v = this.atom();
    for (;;) {
      if (this.isOp('(')) {
        const { line } = this.t[this.i++];
        const args = [];
        while (!this.isOp(')')) {
          if (this.peek()?.type === 'name' && this.isOp('=', 1)) {
            throw new PyError('SyntaxError', '這個版本不支援關鍵字參數（例如 sep=、end=）', line);
          }
          args.push(this.expr());
          if (!this.isOp(')')) this.expectOp(',');
        }
        this.i++;
        const callee = v;
        v = (env) => callFunction(callee(env), args.map((a) => a(env)), env.ctx, line);
      } else if (this.isOp('[')) {
        const { line } = this.t[this.i++];
        let start = null;
        let end = null;
        let isSlice = false;
        if (!this.isOp(':')) start = this.expr();
        if (this.isOp(':')) {
          isSlice = true;
          this.i++;
          if (!this.isOp(']')) end = this.expr();
        }
        this.expectOp(']');
        const obj = v;
        v = isSlice
          ? (env) => slice(obj(env), start && start(env), end && end(env), line)
          : (env) => getItem(obj(env), start(env), line);
      } else if (this.isOp('.')) {
        this.i++;
        const t = this.peek();
        if (t?.type !== 'name') throw new PyError('SyntaxError', 'invalid syntax（. 後面要接名稱）', t?.line ?? this.line);
        this.i++;
        const obj = v;
        v = (env) => getAttr(obj(env), t.value, t.line);
      } else {
        return v;
      }
    }
  }

  atom() {
    const t = this.peek();
    if (!t) throw new PyError('SyntaxError', 'invalid syntax（這一行好像沒寫完）', this.line);
    this.i++;
    if (t.type === 'int') return () => t.value;
    if (t.type === 'float') return () => new PyFloat(t.value);
    if (t.type === 'str') {
      let s = t.value;
      while (this.peek()?.type === 'str') s += this.t[this.i++].value; // 相鄰字串自動接起來
      return () => s;
    }
    if (t.type === 'name') {
      if (t.value === 'True') return () => true;
      if (t.value === 'False') return () => false;
      if (t.value === 'None') return () => null;
      if (['and', 'or', 'in', 'is', 'if', 'else', 'for', 'def', 'return', 'while'].includes(t.value)) {
        throw new PyError('SyntaxError', `invalid syntax（'${t.value}' 不能放在這裡）`, t.line);
      }
      return (env) => env.lookup(t.value, t.line);
    }
    if (t.type === 'op' && t.value === '(') {
      if (this.isOp(')')) {
        this.i++;
        return () => tuple([]);
      }
      const inner = this.exprList();
      this.expectOp(')');
      return inner;
    }
    if (t.type === 'op' && t.value === '[') {
      const items = [];
      while (!this.isOp(']')) {
        items.push(this.expr());
        if (!this.isOp(']')) this.expectOp(',');
      }
      this.i++;
      return (env) => items.map((f) => f(env));
    }
    if (t.type === 'op' && t.value === '{') {
      const pairs = [];
      while (!this.isOp('}')) {
        const k = this.expr();
        this.expectOp(':');
        const val = this.expr();
        pairs.push([k, val]);
        if (!this.isOp('}')) this.expectOp(',');
      }
      this.i++;
      return (env) => {
        const m = new Map();
        for (const [k, val] of pairs) m.set(dictKey(k(env), t.line), val(env));
        return m;
      };
    }
    throw new PyError('SyntaxError', `invalid syntax（'${t.value}' 不能放在這裡）`, t.line);
  }
}

function getItem(obj, key, line) {
  if (obj instanceof Map) {
    const k = dictKey(key, line);
    if (!obj.has(k)) throw new PyError('KeyError', pyRepr(key), line);
    return obj.get(k);
  }
  if (Array.isArray(obj) || typeof obj === 'string') {
    if (!isInt(key) && typeof key !== 'boolean') {
      throw new PyError('TypeError', `${typeName(obj)} indices must be integers, not ${typeName(key)}`, line);
    }
    let idx = num(key);
    if (idx < 0) idx += obj.length;
    if (idx < 0 || idx >= obj.length) throw new PyError('IndexError', `${typeName(obj)} index out of range`, line);
    return obj[idx];
  }
  throw new PyError('TypeError', `'${typeName(obj)}' object is not subscriptable`, line);
}

function slice(obj, start, end, line) {
  if (!Array.isArray(obj) && typeof obj !== 'string') {
    throw new PyError('TypeError', `'${typeName(obj)}' object is not subscriptable`, line);
  }
  const r = obj.slice(start == null ? undefined : num(start), end == null ? undefined : num(end));
  return Array.isArray(obj) && obj.__tuple ? tuple(r) : r;
}

function getAttr(obj, name, line) {
  const method = (fn) => new Builtin(name, fn);
  if (obj instanceof Map) {
    if (name === 'items') return method(() => [...obj].map(([k, v]) => tuple([k, v])));
    if (name === 'keys') return method(() => [...obj.keys()]);
    if (name === 'values') return method(() => [...obj.values()]);
    if (name === 'get') return method((k, d = null) => (obj.has(dictKey(k, line)) ? obj.get(dictKey(k, line)) : d));
  }
  if (Array.isArray(obj) && !obj.__tuple) {
    if (name === 'append') return method((x) => (obj.push(x), null));
    if (name === 'pop') {
      return method((i) => {
        if (!obj.length) throw new PyError('IndexError', 'pop from empty list', line);
        return i === undefined ? obj.pop() : obj.splice(num(i), 1)[0];
      });
    }
  }
  if (typeof obj === 'string') {
    if (name === 'upper') return method(() => obj.toUpperCase());
    if (name === 'lower') return method(() => obj.toLowerCase());
    if (name === 'strip') return method(() => obj.trim());
    if (name === 'split') return method((sep) => (sep == null ? obj.trim().split(/\s+/).filter(Boolean) : obj.split(sep)));
    if (name === 'join') return method((items) => iterate(items, line).map((x) => {
      if (typeof x !== 'string') throw new PyError('TypeError', `sequence item: expected str instance, ${typeName(x)} found`, line);
      return x;
    }).join(obj));
    if (name === 'replace') return method((a, b) => obj.split(a).join(b));
  }
  throw new PyError('AttributeError', `'${typeName(obj)}' object has no attribute '${name}'`, line);
}

// ---------------------------------------------------------------------------
// 敘述剖析
// ---------------------------------------------------------------------------

function parseProgram(src) {
  const lines = logicalLines(src);
  let pos = 0;

  const nameOf = (t) => t?.type === 'name' && t.value;
  const header = (ln, startIdx) => {
    const last = ln.tokens[ln.tokens.length - 1];
    if (!(last.type === 'op' && last.value === ':')) {
      throw new PyError('SyntaxError', "expected ':'（這一行最後要有冒號，冒號後面的內容請換到下一行並縮排）", ln.line);
    }
    return new ExprParser(ln.tokens.slice(startIdx, -1), ln.line);
  };

  function block(indent) {
    const stmts = [];
    while (pos < lines.length) {
      const ln = lines[pos];
      if (ln.indent < indent) break;
      if (ln.indent > indent) throw new PyError('IndentationError', 'unexpected indent（多了縮排）', ln.line);
      pos++;
      stmts.push(statement(ln));
    }
    return stmts;
  }

  function suite(ln) {
    if (pos >= lines.length || lines[pos].indent <= ln.indent) {
      throw new PyError('IndentationError', `expected an indented block after line ${ln.line}（冒號後面的程式要縮排）`, lines[pos]?.line ?? ln.line);
    }
    return block(lines[pos].indent);
  }

  function statement(ln) {
    const toks = ln.tokens;
    const kw = nameOf(toks[0]);
    const line = ln.line;

    if (kw === 'def') {
      const name = nameOf(toks[1]);
      if (!name) throw new PyError('SyntaxError', 'invalid syntax（def 後面要接函式名稱）', line);
      const p = header(ln, 2);
      p.expectOp('(');
      const params = [];
      while (!p.isOp(')')) {
        const t = p.peek();
        if (t?.type !== 'name') throw new PyError('SyntaxError', 'invalid syntax（參數要是名稱）', line);
        params.push(t.value);
        p.i++;
        if (!p.isOp(')')) p.expectOp(',');
      }
      p.i++;
      // 允許回傳型態標註：def f(x) -> int:
      if (p.isOp('-') && p.isOp('>', 1)) {
        p.i += 2;
        p.expr();
      }
      p.ensureDone();
      const body = suite(ln);
      return { line, exec(env) {
        env.set(name, new PyFunction(name, params, body, env));
      } };
    }

    if (kw === 'if') {
      const branches = [];
      const p = header(ln, 1);
      const cond = p.expr();
      p.ensureDone();
      branches.push({ cond, body: suite(ln) });
      let elseBody = null;
      while (pos < lines.length && lines[pos].indent === ln.indent) {
        const next = lines[pos];
        const k = nameOf(next.tokens[0]);
        if (k === 'elif') {
          pos++;
          const q = header(next, 1);
          const c = q.expr();
          q.ensureDone();
          branches.push({ cond: c, body: suite(next) });
        } else if (k === 'else') {
          pos++;
          header(next, 1).ensureDone();
          elseBody = suite(next);
          break;
        } else {
          break;
        }
      }
      return { line, exec(env) {
        for (const b of branches) {
          if (truthy(b.cond(env))) return runBlock(b.body, env);
        }
        if (elseBody) runBlock(elseBody, env);
      } };
    }

    if (kw === 'elif' || kw === 'else') {
      throw new PyError('SyntaxError', `invalid syntax（'${kw}' 前面要有對齊的 if）`, line);
    }

    if (kw === 'for') {
      const inIdx = toks.findIndex((t, k) => k > 0 && t.type === 'name' && t.value === 'in');
      if (inIdx < 0) throw new PyError('SyntaxError', "invalid syntax（for 迴圈少了 'in'）", line);
      const targets = toks.slice(1, inIdx).filter((t) => !(t.type === 'op' && [',', '(', ')'].includes(t.value)));
      if (!targets.length || targets.some((t) => t.type !== 'name')) {
        throw new PyError('SyntaxError', 'invalid syntax（for 後面要接變數名稱）', line);
      }
      const p = header(ln, inIdx + 1);
      const iter = p.exprList();
      p.ensureDone();
      const body = suite(ln);
      const names = targets.map((t) => t.value);
      return { line, exec(env) {
        for (const item of iterate(iter(env), line)) {
          env.ctx.step(line);
          assignNames(env, names, item, line);
          try {
            runBlock(body, env);
          } catch (sig) {
            if (sig === BREAK) break;
            if (sig === CONTINUE) continue;
            throw sig;
          }
        }
      } };
    }

    if (kw === 'while') {
      const p = header(ln, 1);
      const cond = p.expr();
      p.ensureDone();
      const body = suite(ln);
      return { line, exec(env) {
        while (truthy(cond(env))) {
          env.ctx.step(line);
          try {
            runBlock(body, env);
          } catch (sig) {
            if (sig === BREAK) break;
            if (sig === CONTINUE) continue;
            throw sig;
          }
        }
      } };
    }

    if (kw === 'return') {
      const p = new ExprParser(toks.slice(1), line);
      const value = p.done() ? () => null : p.exprList();
      p.ensureDone();
      return { line, exec(env) {
        if (!env.inFunction) throw new PyError('SyntaxError', "'return' outside function", line);
        throw new ReturnSignal(value(env));
      } };
    }
    if (kw === 'pass' && toks.length === 1) return { line, exec() {} };
    if (kw === 'break' && toks.length === 1) return { line, exec() { throw BREAK; } };
    if (kw === 'continue' && toks.length === 1) return { line, exec() { throw CONTINUE; } };

    // 指定：在最外層找 = 或 += 這類符號
    let depth = 0;
    let eqIdx = -1;
    toks.forEach((t, k) => {
      if (t.type !== 'op') return;
      if ('([{'.includes(t.value)) depth++;
      else if (')]}'.includes(t.value)) depth--;
      else if (depth === 0 && eqIdx < 0 && ['=', '+=', '-=', '*=', '/=', '//=', '%=', '**='].includes(t.value)) eqIdx = k;
    });
    if (eqIdx >= 0) {
      const op = toks[eqIdx].value;
      const right = new ExprParser(toks.slice(eqIdx + 1), line);
      const value = right.exprList();
      right.ensureDone();
      const target = toks.slice(0, eqIdx);
      // 多個名稱：a, b = ...
      if (op === '=' && target.some((t) => t.type === 'op' && t.value === ',')) {
        const names = target.filter((t) => !(t.type === 'op' && [',', '(', ')'].includes(t.value)));
        if (names.some((t) => t.type !== 'name')) throw new PyError('SyntaxError', 'cannot assign to expression', line);
        return { line, exec(env) {
          assignNames(env, names.map((t) => t.value), value(env), line);
        } };
      }
      if (target.length === 1 && target[0].type === 'name') {
        const name = target[0].value;
        if (['True', 'False', 'None'].includes(name)) throw new PyError('SyntaxError', `cannot assign to ${name}`, line);
        return { line, exec(env) {
          const v = value(env);
          env.set(name, op === '=' ? v : binop(op.slice(0, -1), env.lookup(name, line), v, line));
        } };
      }
      // a[i] = x
      const last = target[target.length - 1];
      if (last?.type === 'op' && last.value === ']') {
        let d = 0;
        let open = -1;
        for (let k = target.length - 1; k >= 0; k--) {
          const t = target[k];
          if (t.type === 'op' && t.value === ']') d++;
          if (t.type === 'op' && t.value === '[') d--;
          if (d === 0) {
            open = k;
            break;
          }
        }
        const objP = new ExprParser(target.slice(0, open), line);
        const obj = objP.expr();
        objP.ensureDone();
        const keyP = new ExprParser(target.slice(open + 1, -1), line);
        const key = keyP.expr();
        keyP.ensureDone();
        return { line, exec(env) {
          const o = obj(env);
          const k = key(env);
          const v = op === '=' ? value(env) : binop(op.slice(0, -1), getItem(o, k, line), value(env), line);
          if (o instanceof Map) o.set(dictKey(k, line), v);
          else if (Array.isArray(o) && !o.__tuple) {
            let idx = num(k);
            if (idx < 0) idx += o.length;
            if (idx < 0 || idx >= o.length) throw new PyError('IndexError', 'list assignment index out of range', line);
            o[idx] = v;
          } else throw new PyError('TypeError', `'${typeName(o)}' object does not support item assignment`, line);
        } };
      }
      throw new PyError('SyntaxError', 'cannot assign to expression', line);
    }

    const p = new ExprParser(toks, line);
    const e = p.exprList();
    p.ensureDone();
    return { line, exec(env) {
      e(env);
    } };
  }

  const program = block(0);
  if (pos < lines.length) throw new PyError('IndentationError', 'unexpected indent（多了縮排）', lines[pos].line);
  return program;
}

function assignNames(env, names, value, line) {
  if (names.length === 1) {
    env.set(names[0], value);
    return;
  }
  const items = iterate(value, line);
  if (items.length !== names.length) {
    const what = items.length > names.length ? `too many values to unpack (expected ${names.length})` : `not enough values to unpack (expected ${names.length}, got ${items.length})`;
    throw new PyError('ValueError', what, line);
  }
  names.forEach((n, k) => env.set(n, items[k]));
}

// ---------------------------------------------------------------------------
// 執行
// ---------------------------------------------------------------------------

class ReturnSignal {
  constructor(value) {
    this.value = value;
  }
}
const BREAK = { signal: 'break' };
const CONTINUE = { signal: 'continue' };

class Env {
  constructor(parent, ctx, inFunction = false) {
    this.vars = new Map();
    this.parent = parent;
    this.ctx = ctx;
    this.inFunction = inFunction;
  }

  lookup(name, line) {
    for (let e = this; e; e = e.parent) if (e.vars.has(name)) return e.vars.get(name);
    if (BUILTINS[name]) return BUILTINS[name];
    throw new PyError('NameError', `name '${name}' is not defined`, line);
  }

  set(name, value) {
    this.vars.set(name, value);
  }
}

function runBlock(stmts, env) {
  for (const s of stmts) {
    env.ctx.step(s.line);
    env.ctx.line = s.line;
    s.exec(env);
  }
}

function callFunction(fn, args, ctx, line) {
  if (fn instanceof Builtin) return fn.fn(...args);
  if (fn instanceof PyFunction) {
    if (args.length !== fn.params.length) {
      throw new PyError('TypeError', `${fn.name}() takes ${fn.params.length} positional argument${fn.params.length === 1 ? '' : 's'} but ${args.length} ${args.length === 1 ? 'was' : 'were'} given`, line);
    }
    if (++ctx.depth > 200) throw new PyError('RecursionError', 'maximum recursion depth exceeded', line);
    const env = new Env(fn.closure, ctx, true);
    fn.params.forEach((p, k) => env.set(p, args[k]));
    try {
      runBlock(fn.body, env);
      return null;
    } catch (sig) {
      if (sig instanceof ReturnSignal) return sig.value;
      throw sig;
    } finally {
      ctx.depth--;
    }
  }
  throw new PyError('TypeError', `'${typeName(fn)}' object is not callable`, line);
}

/** 目前執行中的輸出（內建函式 print 會寫到這裡） */
let currentCtx = null;

const toInt = (x) => {
  if (isFloat(x)) {
    if (!Number.isFinite(x.v)) throw new PyError('OverflowError', 'cannot convert float infinity to integer', currentCtx?.line);
    return Math.trunc(x.v);
  }
  if (isInt(x)) return x;
  if (typeof x === 'boolean') return +x;
  if (typeof x === 'string' && /^\s*[+-]?\d+\s*$/.test(x)) return parseInt(x, 10);
  throw new PyError('ValueError', `invalid literal for int() with base 10: ${pyRepr(x)}`, currentCtx?.line);
};

const needNumber = (name, x) => {
  if (!isNumeric(x)) throw new PyError('TypeError', `type ${typeName(x)} doesn't define __round__ method`, currentCtx?.line);
  return x;
};

const BUILTINS = {
  print: new Builtin('print', (...args) => {
    if (currentCtx.output.length >= MAX_OUTPUT_LINES) throw new PyError('RuntimeError', '輸出太多行了', currentCtx.line);
    currentCtx.output.push(args.map(pyStr).join(' '));
    return null;
  }),
  int: new Builtin('int', (x = 0) => toInt(x)),
  float: new Builtin('float', (x = 0) => {
    if (isNumeric(x)) return new PyFloat(num(x));
    if (typeof x === 'string' && x.trim() !== '' && !Number.isNaN(Number(x))) return new PyFloat(Number(x));
    throw new PyError('ValueError', `could not convert string to float: ${pyRepr(x)}`, currentCtx?.line);
  }),
  str: new Builtin('str', (x = '') => pyStr(x)),
  bool: new Builtin('bool', (x = false) => truthy(x)),
  round: new Builtin('round', (x, n) => {
    needNumber('round', x);
    if (n === undefined || n === null) return isFloat(x) ? bankersRound(x.v) : num(x);
    const f = 10 ** num(n);
    const r = bankersRound(num(x) * f) / f;
    return isFloat(x) ? new PyFloat(r) : r;
  }),
  len: new Builtin('len', (x) => {
    if (typeof x === 'string' || Array.isArray(x)) return x.length;
    if (x instanceof Map) return x.size;
    throw new PyError('TypeError', `object of type '${typeName(x)}' has no len()`, currentCtx?.line);
  }),
  range: new Builtin('range', (a, b, c = 1) => {
    const [start, stop] = b === undefined ? [0, a] : [a, b];
    for (const v of [start, stop, c]) {
      if (!isInt(v) && typeof v !== 'boolean') throw new PyError('TypeError', `'${typeName(v)}' object cannot be interpreted as an integer`, currentCtx?.line);
    }
    if (num(c) === 0) throw new PyError('ValueError', 'range() arg 3 must not be zero', currentCtx?.line);
    const out = [];
    for (let v = num(start); num(c) > 0 ? v < num(stop) : v > num(stop); v += num(c)) {
      out.push(v);
      if (out.length > MAX_STEPS) throw new PyError('MemoryError', 'range 太大了', currentCtx?.line);
    }
    return out;
  }),
  abs: new Builtin('abs', (x) => mk(Math.abs(num(needNumber('abs', x))), isFloat(x))),
  min: new Builtin('min', (...xs) => pick(xs, (a, b) => compare('<', a, b))),
  max: new Builtin('max', (...xs) => pick(xs, (a, b) => compare('>', a, b))),
  sum: new Builtin('sum', (xs) => iterate(xs).reduce((a, b) => binop('+', a, b, currentCtx?.line), 0)),
  sorted: new Builtin('sorted', (xs) => iterate(xs).sort((a, b) => (compare('<', a, b) ? -1 : compare('>', a, b) ? 1 : 0))),
  list: new Builtin('list', (xs = []) => iterate(xs)),
};

function pick(xs, better) {
  const items = xs.length === 1 ? iterate(xs[0]) : xs;
  if (!items.length) throw new PyError('ValueError', 'arg is an empty sequence', currentCtx?.line);
  return items.reduce((a, b) => (better(b, a) ? b : a));
}

/**
 * 執行一段 Python 程式。
 * @returns {{ output: string[], error: null | { type: string, message: string, line: number } }}
 *   output：print 印出的每一行（出錯前印出的也會保留）
 */
export function runPython(source) {
  const ctx = {
    output: [],
    steps: 0,
    depth: 0,
    line: 1,
    step(line) {
      if (++this.steps > MAX_STEPS) throw new PyError('TimeoutError', '程式執行太久（可能是無窮迴圈），已經停止', line);
    },
  };
  currentCtx = ctx;
  try {
    const program = parseProgram(source);
    runBlock(program, new Env(null, ctx));
    return { output: ctx.output, error: null };
  } catch (err) {
    if (err instanceof PyError) {
      return { output: ctx.output, error: { type: err.pyType, message: err.pyMessage, line: err.line ?? ctx.line } };
    }
    if (err === BREAK || err === CONTINUE) {
      return { output: ctx.output, error: { type: 'SyntaxError', message: `'${err.signal}' outside loop`, line: ctx.line } };
    }
    if (err instanceof RangeError) {
      return { output: ctx.output, error: { type: 'RecursionError', message: 'maximum recursion depth exceeded', line: ctx.line } };
    }
    throw err;
  } finally {
    currentCtx = null;
  }
}

/** 把執行結果排成終端機畫面的文字 */
export function formatTerminal(fileName, result, sourceLines = []) {
  const lines = [`$ python3 ${fileName}`, ...result.output];
  if (result.error) {
    const { type, message, line } = result.error;
    lines.push('Traceback (most recent call last):');
    lines.push(`  File "${fileName}", line ${line}`);
    const code = sourceLines[line - 1];
    if (code != null && code.trim()) lines.push(`    ${code.trim()}`);
    lines.push(`${type}: ${message}`);
  }
  lines.push('$ _');
  return lines.join('\n');
}
