/**
 * JSON with comments (JSONC), as Windows Terminal writes `settings.json`:
 * `//` and `/* *\/` comments, trailing commas, an optional byte order mark.
 *
 * The parser keeps the source offset of every node, and the edit functions
 * splice only the text of the value they change. Comments, key order,
 * indentation and line endings elsewhere in the file stay byte for byte.
 */
import type { JsonValue } from '../api';

interface Span {
  /** Offset of the first character of the value. */
  start: number;
  /** Offset just past its last character. */
  end: number;
}

export type JsoncNode =
  | (Span & { type: 'object'; props: JsoncProp[] })
  | (Span & { type: 'array'; items: JsoncNode[] })
  | (Span & { type: 'string'; value: string })
  | (Span & { type: 'number'; value: number })
  | (Span & { type: 'boolean'; value: boolean })
  | (Span & { type: 'null'; value: null });

export interface JsoncProp {
  key: string;
  /** Offset of the key's opening quote. */
  start: number;
  value: JsoncNode;
}

/** A path into the document: object keys and array indices. */
export type JsoncPath = readonly (string | number)[];

export class JsoncError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
    this.name = 'JsoncError';
  }
}

const MAX_DEPTH = 128;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** `line L, column C` of `offset` (both 1-based). */
export function position(text: string, offset: number): string {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  const column = offset - before.lastIndexOf('\n');
  return `line ${line}, column ${column}`;
}

class Parser {
  private i = 0;

  constructor(private readonly text: string) {
    if (text.charCodeAt(0) === 0xfeff) this.i = 1;
  }

  parse(): JsoncNode {
    this.trivia();
    const root = this.value(0);
    this.trivia();
    if (this.i < this.text.length) this.fail('unexpected text after the end');
    return root;
  }

  private fail(message: string, at = this.i): never {
    throw new JsoncError(`${position(this.text, at)}: ${message}`, at);
  }

  /** Skip whitespace and comments. */
  private trivia(): void {
    const t = this.text;
    while (this.i < t.length) {
      const c = t[this.i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        this.i++;
      } else if (c === '/' && t[this.i + 1] === '/') {
        const nl = t.indexOf('\n', this.i);
        this.i = nl === -1 ? t.length : nl;
      } else if (c === '/' && t[this.i + 1] === '*') {
        const close = t.indexOf('*/', this.i + 2);
        if (close === -1) this.fail('unclosed /* comment');
        this.i = close + 2;
      } else {
        return;
      }
    }
  }

  private value(depth: number): JsoncNode {
    if (depth > MAX_DEPTH) this.fail('nested too deeply');
    const t = this.text;
    const start = this.i;
    const c = t[this.i];
    if (c === '{') return this.object(depth);
    if (c === '[') return this.array(depth);
    if (c === '"') {
      const value = this.string();
      return { type: 'string', start, end: this.i, value };
    }
    for (const [word, value] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (t.startsWith(word, this.i)) {
        this.i += word.length;
        return value === null
          ? { type: 'null', start, end: this.i, value }
          : { type: 'boolean', start, end: this.i, value };
      }
    }
    NUMBER.lastIndex = this.i;
    const m = NUMBER.exec(t);
    if (m) {
      this.i += m[0].length;
      return { type: 'number', start, end: this.i, value: Number(m[0]) };
    }
    return this.fail(
      this.i >= t.length ? 'unexpected end of file' : 'expected a value',
    );
  }

  private string(): string {
    const t = this.text;
    const start = this.i;
    let j = this.i + 1;
    while (j < t.length && t[j] !== '"') {
      if (t[j] === '\\') j++;
      else if (t[j] === '\n') this.fail('line break inside a string', j);
      j++;
    }
    if (j >= t.length) this.fail('unclosed string', start);
    this.i = j + 1;
    try {
      return JSON.parse(t.slice(start, this.i)) as string;
    } catch {
      return this.fail('invalid string', start);
    }
  }

  private object(depth: number): JsoncNode {
    const start = this.i;
    this.i++; // {
    const props: JsoncProp[] = [];
    this.trivia();
    while (this.text[this.i] !== '}') {
      if (this.text[this.i] !== '"') this.fail('expected a "key" or }');
      const keyStart = this.i;
      const key = this.string();
      this.trivia();
      if (this.text[this.i] !== ':') this.fail('expected :');
      this.i++;
      this.trivia();
      props.push({ key, start: keyStart, value: this.value(depth + 1) });
      this.trivia();
      if (this.text[this.i] === ',') {
        this.i++;
        this.trivia();
      } else if (this.text[this.i] !== '}') {
        this.fail('expected , or }');
      }
    }
    this.i++; // }
    return { type: 'object', start, end: this.i, props };
  }

  private array(depth: number): JsoncNode {
    const start = this.i;
    this.i++; // [
    const items: JsoncNode[] = [];
    this.trivia();
    while (this.text[this.i] !== ']') {
      if (this.i >= this.text.length) this.fail('unexpected end of file');
      items.push(this.value(depth + 1));
      this.trivia();
      if (this.text[this.i] === ',') {
        this.i++;
        this.trivia();
      } else if (this.text[this.i] !== ']') {
        this.fail('expected , or ]');
      }
    }
    this.i++; // ]
    return { type: 'array', start, end: this.i, items };
  }
}

/** Parse JSONC; throws `JsoncError` with the line and column of the problem. */
export function parseJsonc(text: string): JsoncNode {
  return new Parser(text).parse();
}

/** The plain value of a node (comments dropped; a repeated key: last wins). */
export function nodeValue(node: JsoncNode): JsonValue {
  switch (node.type) {
    case 'object': {
      const out: Record<string, JsonValue> = {};
      for (const p of node.props) out[p.key] = nodeValue(p.value);
      return out;
    }
    case 'array':
      return node.items.map(nodeValue);
    default:
      return node.value;
  }
}

/** The last property named `key` (the one a JSON reader uses). */
export function findProp(node: JsoncNode, key: string): JsoncProp | undefined {
  if (node.type !== 'object') return undefined;
  for (let i = node.props.length - 1; i >= 0; i--) {
    if (node.props[i].key === key) return node.props[i];
  }
  return undefined;
}

export function findNode(
  root: JsoncNode,
  path: JsoncPath,
): JsoncNode | undefined {
  let node: JsoncNode | undefined = root;
  for (const seg of path) {
    if (!node) return undefined;
    if (typeof seg === 'number') {
      node = node.type === 'array' ? node.items[seg] : undefined;
    } else {
      node = findProp(node, seg)?.value;
    }
  }
  return node;
}

// ---------------------------------------------------------------------------
// Edits

type Container = Extract<JsoncNode, { type: 'object' | 'array' }>;

interface Child {
  start: number;
  end: number;
}

const childrenOf = (c: Container): Child[] =>
  c.type === 'object'
    ? c.props.map((p) => ({ start: p.start, end: p.value.end }))
    : c.items.map((n) => ({ start: n.start, end: n.end }));

const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');

function lineStart(text: string, offset: number): number {
  return text.lastIndexOf('\n', offset - 1) + 1;
}

/** Offset of the line break ending the line of `offset` (before a `\r`). */
function lineEnd(text: string, offset: number): number {
  const nl = text.indexOf('\n', offset);
  if (nl === -1) return text.length;
  return text[nl - 1] === '\r' ? nl - 1 : nl;
}

/** Offset just past the line break ending the line of `offset`. */
function nextLine(text: string, offset: number): number {
  const nl = text.indexOf('\n', offset);
  return nl === -1 ? text.length : nl + 1;
}

const leadingIndent = (text: string, offset: number): string =>
  /^[ \t]*/.exec(text.slice(lineStart(text, offset)))?.[0] ?? '';

/** The child starts its own line (only indentation before it). */
const ownsLineStart = (text: string, offset: number): boolean =>
  text.slice(lineStart(text, offset), offset).trim() === '';

/** Only spaces, tabs and comments from `offset` to the end of its line. */
function restIsTrivia(text: string, offset: number): boolean {
  const rest = text.slice(offset, lineEnd(text, offset)).trim();
  return (
    rest === '' ||
    rest.startsWith('//') ||
    (rest.startsWith('/*') && rest.indexOf('*/', 2) === rest.length - 2)
  );
}

/** Offset of a `,` that follows `offset` on the same line, or -1. */
function commaAfter(text: string, offset: number): number {
  let j = offset;
  while (text[j] === ' ' || text[j] === '\t') j++;
  return text[j] === ',' ? j : -1;
}

/** The indentation step of the file: the first nested line's extra indent. */
function indentUnit(text: string, root: JsoncNode): string {
  const queue: JsoncNode[] = [root];
  while (queue.length > 0) {
    const node = queue.shift() as JsoncNode;
    if (node.type !== 'object' && node.type !== 'array') continue;
    const children = childrenOf(node);
    const first = children[0];
    if (first && ownsLineStart(text, first.start)) {
      const parent = leadingIndent(text, node.start);
      const child = leadingIndent(text, first.start);
      if (child.startsWith(parent) && child.length > parent.length) {
        return child.slice(parent.length);
      }
    }
    queue.push(
      ...(node.type === 'object' ? node.props.map((p) => p.value) : node.items),
    );
  }
  return '    ';
}

function render(value: JsonValue, indent: string, unit: string, eol: string) {
  return JSON.stringify(value, null, unit)
    .split('\n')
    .join(eol + indent);
}

const splice = (text: string, from: number, to: number, insert: string) =>
  text.slice(0, from) + insert + text.slice(to);

/** `{ a: { b: value } }` for the keys of `path`; `value` for an empty path. */
function nested(path: JsoncPath, value: JsonValue): JsonValue {
  let out = value;
  for (let i = path.length - 1; i >= 0; i--) {
    const seg = path[i];
    if (typeof seg === 'number') {
      throw new Error(`cannot create array index ${seg}`);
    }
    out = { [seg]: out };
  }
  return out;
}

/** Insert a member (`"key": value` or an array item) as the last child. */
function insertChild(
  text: string,
  root: JsoncNode,
  container: Container,
  key: string | null,
  value: JsonValue,
): string {
  const unit = indentUnit(text, root);
  const eol = eolOf(text);
  const children = childrenOf(container);
  const parentIndent = leadingIndent(text, container.start);
  const first = children[0];
  const ownLines = first ? ownsLineStart(text, first.start) : true;
  const childIndent =
    first && ownLines ? leadingIndent(text, first.start) : parentIndent + unit;
  const member = (indent: string) =>
    (key === null ? '' : `${JSON.stringify(key)}: `) +
    render(value, indent, unit, eol);

  const last = children[children.length - 1];
  if (!last) {
    const open = container.start + 1;
    const close = container.end - 1;
    const inner = text.slice(open, close);
    if (inner.trim() === '') {
      return splice(
        text,
        open,
        close,
        `${eol}${childIndent}${member(childIndent)}${eol}${parentIndent}`,
      );
    }
    return splice(
      text,
      open,
      open,
      `${eol}${childIndent}${member(childIndent)}`,
    );
  }

  const comma = commaAfter(text, last.end);
  const afterLast = comma === -1 ? last.end : comma + 1;
  if (ownLines && restIsTrivia(text, afterLast)) {
    // Insert on a new line after the last member (after its line comment),
    // and keep a trailing-comma style if the file uses one.
    const at = lineEnd(text, afterLast);
    const line = `${eol}${childIndent}${member(childIndent)}${comma === -1 ? '' : ','}`;
    const withNew = splice(text, at, at, line);
    return comma === -1 ? splice(withNew, last.end, last.end, ',') : withNew;
  }
  // Members share a line: insert inline after the last one.
  const inline = ` ${member(parentIndent)}`;
  return comma === -1
    ? splice(text, last.end, last.end, `,${inline}`)
    : splice(text, afterLast, afterLast, inline);
}

/** Remove child `index` of `container`, with its comma and own line. */
function removeChild(text: string, container: Container, index: number) {
  const children = childrenOf(container);
  const child = children[index];
  const comma = commaAfter(text, child.end);
  const after = comma === -1 ? child.end : comma + 1;
  const prev = index > 0 ? children[index - 1] : null;
  const isLast = index === children.length - 1;

  if (ownsLineStart(text, child.start) && restIsTrivia(text, after)) {
    let out = splice(
      text,
      lineStart(text, child.start),
      nextLine(text, after),
      '',
    );
    // The previous member's comma would now dangle before the closing
    // bracket; drop it unless the file uses trailing commas throughout.
    if (isLast && comma === -1 && prev) {
      const prevComma = commaAfter(out, prev.end);
      if (prevComma !== -1) out = splice(out, prevComma, prevComma + 1, '');
    }
    return out;
  }
  if (comma !== -1) {
    let to = after;
    while (text[to] === ' ' || text[to] === '\t') to++;
    return splice(text, child.start, to, '');
  }
  if (prev) return splice(text, prev.end, child.end, '');
  return splice(text, child.start, child.end, '');
}

/**
 * Set the value at `path`, creating missing objects on the way. Only the
 * changed value's text is replaced, or one member is inserted.
 */
export function setJsonc(
  text: string,
  path: JsoncPath,
  value: JsonValue,
): string {
  const root = parseJsonc(text);
  const unit = indentUnit(text, root);
  const eol = eolOf(text);
  let node: JsoncNode = root;
  for (let i = 0; i < path.length; i++) {
    const seg = path[i];
    if (typeof seg === 'number') {
      if (node.type !== 'array' || !node.items[seg]) {
        throw new Error(
          `no array item ${seg} at ${path.slice(0, i).join('.')}`,
        );
      }
      node = node.items[seg];
      continue;
    }
    if (node.type !== 'object') {
      // Not an object where one is needed: replace it.
      const indent = leadingIndent(text, node.start);
      return splice(
        text,
        node.start,
        node.end,
        render(nested(path.slice(i), value), indent, unit, eol),
      );
    }
    const prop = findProp(node, seg);
    if (!prop) {
      return insertChild(
        text,
        root,
        node,
        seg,
        nested(path.slice(i + 1), value),
      );
    }
    node = prop.value;
  }
  const indent = leadingIndent(text, node.start);
  return splice(text, node.start, node.end, render(value, indent, unit, eol));
}

/** Remove the member at `path` (every repeat of a key); unchanged when absent. */
export function removeJsonc(text: string, path: JsoncPath): string {
  if (path.length === 0) throw new Error('cannot remove the root');
  let out = text;
  for (;;) {
    const root = parseJsonc(out);
    const parent = findNode(root, path.slice(0, -1));
    const last = path[path.length - 1];
    if (!parent) return out;
    if (typeof last === 'number') {
      if (parent.type !== 'array' || !parent.items[last]) return out;
      return removeChild(out, parent, last);
    }
    if (parent.type !== 'object') return out;
    let index = parent.props.length - 1;
    while (index >= 0 && parent.props[index].key !== last) index--;
    if (index < 0) return out;
    out = removeChild(out, parent, index);
  }
}

/** Append `value` to the array at `path`. */
export function appendJsonc(
  text: string,
  path: JsoncPath,
  value: JsonValue,
): string {
  const root = parseJsonc(text);
  const array = findNode(root, path);
  if (!array || array.type !== 'array') {
    throw new Error(`${path.join('.')} is not an array`);
  }
  return insertChild(text, root, array, null, value);
}
