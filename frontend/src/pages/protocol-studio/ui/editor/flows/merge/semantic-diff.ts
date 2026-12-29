import { parse } from "@babel/parser";

import type {
    DeltaScope,
    DiffOptions,
    IgnorePattern,
    StepDefinition,
    StepDelta,
    StepDiff,
} from "@pages/protocol-studio/ui/editor/flows/merge/types";

/**
 * Semantic diff of two protocol steps.
 *
 * The engine reduces each side to a comparable form and diffs the forms, so a
 * difference that cannot change the result (whitespace, reordered independent
 * statements, reordered object keys) is recognised as such. It then classifies
 * each real difference for a human reviewer. It never resolves anything.
 *
 * ## How a step is reduced to a comparable form
 * - **Payload / inputs**: parsed as JSON and flattened to `path → value`, so key
 *   order and whitespace do not matter. (If a side is not valid JSON, the two
 *   are compared as normalised text instead.)
 * - **saveData**: the session-key writes, already `key → spec`, compared by key.
 * - **generate / validate code**: parsed to an AST with `@babel/parser` and
 *   reduced — at EVERY depth, not just the top level — to three things that carry
 *   meaning: the values it produces (`return` / `throw` argument expressions),
 *   its branch structure (`if` / `else` / `switch` / `while` / `for` with their
 *   test expressions), and its other statements (declarations / assignments /
 *   calls). Each node is serialised to a canonical string straight from the AST,
 *   so differences that cannot change the result — whitespace, comments,
 *   redundant parentheses, quote style, `x as T` type assertions — collapse to
 *   the same form, and only a real change is reported. Because the reduction is
 *   depth-aware, a logic change buried inside a nested branch is caught too.
 *
 * Parsing uses `{ sourceType: "module", plugins: ["typescript"], errorRecovery:
 * true }` so TypeScript / modern-JS bodies parse. If a body cannot be parsed
 * (the parser errors), the engine falls back to a conservative, parser-free
 * token reducer ({@link reduceCodeHeuristic}) for BOTH sides so the two forms
 * stay comparable; it never throws, and the module stays pure (no IO).
 *
 * It is intentionally conservative — when it cannot prove a change is safe it
 * classifies it as an `intent-conflict` so a person looks at it, never the other
 * way round. The engine only PROPOSES; it resolves nothing.
 *
 * ## Skip-field controls (`options.ignore`, R3)
 * An optional {@link DiffOptions} lets a reviewer exclude noisy fields/paths
 * (timestamps, ids) from the compare. It is a pure PARTITION applied AFTER every
 * delta has been computed and classified exactly as before: a delta a pattern
 * targets (see {@link matchesIgnore}) is removed from {@link StepDiff.deltas} —
 * so it cannot trigger a change/conflict — and recorded in
 * {@link StepDiff.skipped} instead. Classification of KEPT deltas, the
 * {@link StepDiff.summary} roll-up, and the whole no-options result are
 * unchanged. Skipping changes only WHAT IS SHOWN, never the graph.
 */
export const diffSteps = (
    before: StepDefinition,
    after: StepDefinition,
    options?: DiffOptions
): StepDiff => {
    const allDeltas: StepDelta[] = [
        ...diffJsonScope("payload", before.payload, after.payload),
        ...diffJsonScope("inputs", before.inputs, after.inputs),
        ...diffSaveData(before.saveData, after.saveData),
        ...diffCode("generate", before.generate, after.generate),
        ...diffCode("validate", before.validate, after.validate),
    ];

    // Partition into kept vs. skipped. With no ignore config the fast path keeps
    // everything and leaves `skipped` undefined, so the result is byte-for-byte
    // identical to before this option existed.
    const patterns = options?.ignore ?? [];
    const deltas: StepDelta[] = [];
    const skipped: StepDelta[] = [];
    if (patterns.length === 0) {
        deltas.push(...allDeltas);
    } else {
        for (const delta of allDeltas) {
            if (isIgnored(delta, patterns)) skipped.push(delta);
            else deltas.push(delta);
        }
    }

    const summary = { noChange: 0, additiveSafe: 0, intentConflict: 0 };
    for (const delta of deltas) {
        if (delta.classification === "no-change") summary.noChange += 1;
        else if (delta.classification === "additive-safe") summary.additiveSafe += 1;
        else summary.intentConflict += 1;
    }

    // Only attach `skipped` when something was actually hidden, so the field is
    // absent (not `[]`) for the no-ignore and nothing-matched cases.
    return skipped.length > 0 ? { deltas, summary, skipped } : { deltas, summary };
};

// ─────────────────────────── skip-field ignore matching ─────────────────────

/**
 * True when `delta` is targeted by `pattern`, by the rule documented on
 * {@link IgnorePattern}. PURE; no classification or graph effect — it only
 * decides whether a delta is shown in `deltas` or recorded in `skipped`.
 *
 * 1. SCOPE — pattern has no `scope`, or `pattern.scope === delta.scope`.
 * 2. PATH  — `delta.element` equals `pattern.path`, or is nested under it:
 *    it starts with `pattern.path` followed by a `.` or `[` boundary. The
 *    boundary check prevents a sibling false match (`context` must not match
 *    `contextual`). An empty `path` targets nothing.
 *
 * Exported so the skip-field predicate can be unit-tested directly.
 */
export const matchesIgnore = (delta: StepDelta, pattern: IgnorePattern): boolean => {
    if (pattern.scope !== undefined && pattern.scope !== delta.scope) return false;
    if (pattern.path === "") return false;
    const { element } = delta;
    return (
        element === pattern.path ||
        element.startsWith(`${pattern.path}.`) ||
        element.startsWith(`${pattern.path}[`)
    );
};

/** True when ANY pattern targets the delta. */
const isIgnored = (delta: StepDelta, patterns: readonly IgnorePattern[]): boolean =>
    patterns.some((pattern) => matchesIgnore(delta, pattern));

// ───────────────────────────── payload / inputs ─────────────────────────────

/** Diffs a JSON scope (payload / inputs) by flattened path. */
const diffJsonScope = (
    scope: Extract<DeltaScope, "payload" | "inputs">,
    before: string | undefined,
    after: string | undefined
): StepDelta[] => {
    if ((before ?? "") === (after ?? "")) return [];

    const a = tryParseJson(before);
    const b = tryParseJson(after);

    // One side is not JSON: fall back to a normalised-text comparison.
    if (!a.ok || !b.ok) {
        if (normaliseText(before ?? "") === normaliseText(after ?? "")) return [];
        return [
            {
                scope,
                kind: "payload-field",
                element: scope,
                change: "changed",
                classification: "intent-conflict",
                before: normaliseText(before ?? "") || undefined,
                after: normaliseText(after ?? "") || undefined,
                reason: `The ${scope} changed (not valid JSON, so compared as text).`,
            },
        ];
    }

    const flatA = flatten(a.value);
    const flatB = flatten(b.value);
    const deltas: StepDelta[] = [];

    for (const path of sortedUnion(flatA, flatB)) {
        const inA = flatA.has(path);
        const inB = flatB.has(path);
        const va = flatA.get(path);
        const vb = flatB.get(path);

        if (inA && !inB) {
            deltas.push({
                scope,
                kind: "payload-field",
                element: path,
                change: "removed",
                classification: "intent-conflict",
                before: va,
                reason: `The ${scope} field "${path}" was removed, which can change what the step sends.`,
            });
        } else if (!inA && inB) {
            deltas.push({
                scope,
                kind: "payload-field",
                element: path,
                change: "added",
                classification: "additive-safe",
                after: vb,
                reason: `The ${scope} field "${path}" was added; it extends the payload without touching existing fields.`,
            });
        } else if (va !== vb) {
            deltas.push({
                scope,
                kind: "payload-field",
                element: path,
                change: "changed",
                classification: "intent-conflict",
                before: va,
                after: vb,
                reason: `The ${scope} field "${path}" changed value.`,
            });
        }
    }

    return deltas;
};

// ───────────────────────────────── saveData ─────────────────────────────────

/** Diffs the session-key writes by key. */
const diffSaveData = (
    before: Record<string, string> | undefined,
    after: Record<string, string> | undefined
): StepDelta[] => {
    const a = before ?? {};
    const b = after ?? {};
    const deltas: StepDelta[] = [];

    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
        const inA = key in a;
        const inB = key in b;
        if (inA && !inB) {
            deltas.push({
                scope: "saveData",
                kind: "session-key",
                element: key,
                change: "removed",
                classification: "intent-conflict",
                before: a[key],
                reason: `Session key "${key}" is no longer written; a later step may rely on it.`,
            });
        } else if (!inA && inB) {
            deltas.push({
                scope: "saveData",
                kind: "session-key",
                element: key,
                change: "added",
                classification: "additive-safe",
                after: b[key],
                reason: `Session key "${key}" is written in addition; it does not touch existing keys.`,
            });
        } else if (a[key] !== b[key]) {
            deltas.push({
                scope: "saveData",
                kind: "session-key",
                element: key,
                change: "changed",
                classification: "intent-conflict",
                before: a[key],
                after: b[key],
                reason: `Session key "${key}" is written from a different source.`,
            });
        }
    }

    return deltas;
};

// ─────────────────────────────── generate / validate ───────────────────────

/**
 * The meaning-carrying reduction of a code body. The AST path (preferred) fills
 * these from EVERY depth; the heuristic fallback captures returns/guards at any
 * depth but only top-level statements.
 */
interface CodeForm {
    /** Produced values: `return` / `throw` expressions, in source order. */
    returns: string[];
    /** Branch guards (`if`/`else if`/`while`/`for`/`switch`/`case`), in source order. */
    conditions: string[];
    /** Remaining statements (declarations / assignments / calls), in source order. */
    statements: string[];
}

const diffCode = (
    scope: Extract<DeltaScope, "generate" | "validate">,
    before: string | undefined,
    after: string | undefined
): StepDelta[] => {
    if ((before ?? "") === (after ?? "")) return [];

    // Prefer the AST reduction; if EITHER side fails to parse, reduce BOTH with
    // the heuristic fallback so the two comparable forms are produced the same
    // way (mixing an AST form with a heuristic form would invent differences).
    const astA = reduceCodeAst(before ?? "");
    const astB = reduceCodeAst(after ?? "");
    const a = astA && astB ? astA : reduceCodeHeuristic(before ?? "");
    const b = astA && astB ? astB : reduceCodeHeuristic(after ?? "");

    return [
        ...diffReturns(scope, a.returns, b.returns),
        ...diffConditions(scope, a.conditions, b.conditions),
        ...diffStatements(scope, a.statements, b.statements),
    ];
};

// ───────────────────────────── AST code reduction ──────────────────────────

/**
 * A minimal structural view of a Babel AST node. We read the few fields we need
 * off `unknown`-typed slots rather than depend on `@babel/types` at the type
 * level, so the only dependency this module pulls in is `@babel/parser`.
 */
interface AstNode {
    type: string;
    [key: string]: unknown;
}

/** Narrows a value to an {@link AstNode} (an object with a string `type`), else null. */
const asNode = (value: unknown): AstNode | null =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
        ? (value as AstNode)
        : null;

/** Narrows a value to an array of {@link AstNode} (dropping holes / non-nodes). */
const asNodes = (value: unknown): AstNode[] =>
    Array.isArray(value) ? value.map(asNode).filter((n): n is AstNode => n !== null) : [];

/**
 * Reduces a code body to its {@link CodeForm} via a real AST, or returns `null`
 * if it cannot be parsed (so the caller can fall back). Never throws.
 *
 * The AST is walked at every depth: `return`/`throw` arguments become
 * {@link CodeForm.returns}, the test expressions of every branch become
 * {@link CodeForm.conditions}, and every other statement becomes a normalised
 * string in {@link CodeForm.statements}. Each expression is serialised straight
 * from the AST, so formatting, comments, redundant parens, quote style and TS
 * type assertions do not survive into the compared form.
 */
const reduceCodeAst = (src: string): CodeForm | null => {
    if (src.trim() === "") return { returns: [], conditions: [], statements: [] };

    let body: AstNode[];
    try {
        const result = parse(src, {
            sourceType: "module",
            plugins: ["typescript"],
            errorRecovery: true,
        }) as unknown as { program?: { body?: unknown }; errors?: unknown[] };
        // errorRecovery keeps `parse` from throwing on broken input; a non-empty
        // `errors` list means it did not parse cleanly, so fall back.
        if (Array.isArray(result.errors) && result.errors.length > 0) return null;
        body = asNodes(result.program?.body);
    } catch {
        return null;
    }

    const acc: CodeForm = { returns: [], conditions: [], statements: [] };

    /** Last-resort: the node's own source text, normalised. */
    const slice = (node: AstNode): string => {
        const start = typeof node.start === "number" ? node.start : 0;
        const end = typeof node.end === "number" ? node.end : src.length;
        return normaliseExpr(src.slice(start, end));
    };

    const serializeList = (raw: unknown): string => asNodes(raw).map(serialize).join(",");

    const serializeKey = (raw: unknown): string => {
        const node = asNode(raw);
        if (!node) return "";
        if (node.type === "Identifier") return String(node.name ?? "");
        if (node.type === "StringLiteral") return JSON.stringify(node.value);
        if (node.type === "NumericLiteral") return String(node.value);
        return serialize(node);
    };

    const serializeProperty = (raw: unknown): string => {
        const node = asNode(raw);
        if (!node) return "";
        if (node.type === "SpreadElement" || node.type === "RestElement") {
            return `...${serialize(node.argument)}`;
        }
        if (node.type === "ObjectProperty") {
            const key = node.computed ? `[${serialize(node.key)}]` : serializeKey(node.key);
            return node.shorthand ? key : `${key}:${serialize(node.value)}`;
        }
        return slice(node);
    };

    const serializeTemplate = (node: AstNode): string => {
        const quasis = asNodes(node.quasis);
        const exprs = asNodes(node.expressions);
        let out = "`";
        for (let i = 0; i < quasis.length; i += 1) {
            const value = (quasis[i] as { value?: { cooked?: string; raw?: string } }).value;
            out += value?.cooked ?? value?.raw ?? "";
            if (i < exprs.length) out += `\${${serialize(exprs[i])}}`;
        }
        return `${out}\``;
    };

    /** Serialises the init part of a `for (...)` head (a declaration or expression). */
    const serializeForInit = (raw: unknown): string => {
        const node = asNode(raw);
        if (!node) return "";
        if (node.type === "VariableDeclaration") {
            return asNodes(node.declarations)
                .map((d) => {
                    const dn = asNode(d);
                    if (!dn) return "";
                    return `${String(node.kind)} ${serialize(dn.id)}${
                        dn.init ? `=${serialize(dn.init)}` : ""
                    }`;
                })
                .join(",");
        }
        return serialize(node);
    };

    /** Canonical string for an expression node (parens/quotes/formatting erased). */
    const serialize = (raw: unknown): string => {
        const node = asNode(raw);
        if (!node) return "";
        switch (node.type) {
            case "Identifier":
                return String(node.name ?? "");
            case "ThisExpression":
                return "this";
            case "Super":
                return "super";
            case "StringLiteral":
                return JSON.stringify(node.value);
            case "NumericLiteral":
                return String(node.value);
            case "BooleanLiteral":
                return node.value ? "true" : "false";
            case "NullLiteral":
                return "null";
            case "BigIntLiteral":
                return `${String(node.value)}n`;
            case "RegExpLiteral":
                return `/${String(node.pattern)}/${String(node.flags ?? "")}`;
            case "TemplateLiteral":
                return serializeTemplate(node);
            case "MemberExpression":
            case "OptionalMemberExpression": {
                const obj = serialize(node.object);
                const optional =
                    node.type === "OptionalMemberExpression" && node.optional ? "?." : "";
                if (node.computed) return `${obj}${optional}[${serialize(node.property)}]`;
                return `${obj}${optional || "."}${serialize(node.property)}`;
            }
            case "CallExpression":
            case "OptionalCallExpression": {
                const optional =
                    node.type === "OptionalCallExpression" && node.optional ? "?." : "";
                return `${serialize(node.callee)}${optional}(${serializeList(node.arguments)})`;
            }
            case "NewExpression":
                return `new ${serialize(node.callee)}(${serializeList(node.arguments)})`;
            case "BinaryExpression":
            case "LogicalExpression":
                return `${serialize(node.left)}${String(node.operator)}${serialize(node.right)}`;
            case "AssignmentExpression":
                return `${serialize(node.left)}${String(node.operator)}${serialize(node.right)}`;
            case "UnaryExpression": {
                const op = String(node.operator);
                const sep = /[a-z]/i.test(op) ? " " : "";
                return node.prefix === false
                    ? `${serialize(node.argument)}${sep}${op}`
                    : `${op}${sep}${serialize(node.argument)}`;
            }
            case "UpdateExpression": {
                const op = String(node.operator);
                return node.prefix
                    ? `${op}${serialize(node.argument)}`
                    : `${serialize(node.argument)}${op}`;
            }
            case "ConditionalExpression":
                return `${serialize(node.test)}?${serialize(node.consequent)}:${serialize(
                    node.alternate
                )}`;
            case "SequenceExpression":
                return serializeList(node.expressions);
            case "ArrayExpression":
                return `[${serializeList(node.elements)}]`;
            case "ObjectExpression":
                return `{${asNodes(node.properties).map(serializeProperty).join(",")}}`;
            case "SpreadElement":
            case "RestElement":
                return `...${serialize(node.argument)}`;
            case "AwaitExpression":
                return `await ${serialize(node.argument)}`;
            case "YieldExpression":
                return `yield ${serialize(node.argument)}`;
            case "ParenthesizedExpression":
                return serialize(node.expression);
            // TS wrappers carry no runtime value, so compare the inner expression.
            case "TSAsExpression":
            case "TSSatisfiesExpression":
            case "TSNonNullExpression":
            case "TSTypeAssertion":
                return serialize(node.expression);
            default:
                return slice(node);
        }
    };

    const walkBody = (raw: unknown): void => {
        for (const s of asNodes(raw)) walkStatement(s);
    };

    const walkStatement = (raw: unknown): void => {
        const node = asNode(raw);
        if (!node) return;
        switch (node.type) {
            case "ReturnStatement":
                acc.returns.push(node.argument ? `return ${serialize(node.argument)}` : "return");
                return;
            case "ThrowStatement":
                acc.returns.push(`throw ${serialize(node.argument)}`);
                return;
            case "IfStatement":
                acc.conditions.push(`if (${serialize(node.test)})`);
                walkStatement(node.consequent);
                if (node.alternate) walkStatement(node.alternate);
                return;
            case "BlockStatement":
                walkBody(node.body);
                return;
            case "SwitchStatement":
                acc.conditions.push(`switch (${serialize(node.discriminant)})`);
                for (const c of asNodes(node.cases)) {
                    if (c.test) acc.conditions.push(`case ${serialize(c.test)}`);
                    walkBody(c.consequent);
                }
                return;
            case "WhileStatement":
            case "DoWhileStatement":
                acc.conditions.push(`while (${serialize(node.test)})`);
                walkStatement(node.body);
                return;
            case "ForStatement": {
                const init = node.init ? serializeForInit(node.init) : "";
                const test = node.test ? serialize(node.test) : "";
                const update = node.update ? serialize(node.update) : "";
                acc.conditions.push(`for (${init};${test};${update})`);
                walkStatement(node.body);
                return;
            }
            case "ForInStatement":
            case "ForOfStatement": {
                const kw = node.type === "ForInStatement" ? "in" : "of";
                acc.conditions.push(
                    `for (${serializeForInit(node.left)} ${kw} ${serialize(node.right)})`
                );
                walkStatement(node.body);
                return;
            }
            case "VariableDeclaration":
                for (const d of asNodes(node.declarations)) {
                    acc.statements.push(
                        `${String(node.kind)} ${serialize(d.id)}${
                            d.init ? `=${serialize(d.init)}` : ""
                        }`
                    );
                }
                return;
            case "ExpressionStatement":
                acc.statements.push(serialize(node.expression));
                return;
            case "TryStatement": {
                walkStatement(node.block);
                const handler = asNode(node.handler);
                if (handler) walkStatement(handler.body);
                if (node.finalizer) walkStatement(node.finalizer);
                return;
            }
            case "LabeledStatement":
                walkStatement(node.body);
                return;
            case "BreakStatement":
                acc.statements.push("break");
                return;
            case "ContinueStatement":
                acc.statements.push("continue");
                return;
            case "EmptyStatement":
                return;
            // Type-only declarations have no runtime meaning: skip them.
            case "TSTypeAliasDeclaration":
            case "TSInterfaceDeclaration":
            case "TSEnumDeclaration":
            case "TSModuleDeclaration":
            case "TSDeclareFunction":
                return;
            default:
                acc.statements.push(slice(node));
                return;
        }
    };

    // Peel a wrapping `function (…) { … }` / `(…) => { … }` / bare block so the
    // real body is walked. An expression-bodied arrow's expression is its value.
    let stmts = body;
    for (let pass = 0; pass < 4; pass += 1) {
        if (stmts.length !== 1) break;
        const only = stmts[0];
        if (only.type === "FunctionDeclaration") {
            const fnBody = asNode(only.body);
            if (fnBody && fnBody.type === "BlockStatement") {
                stmts = asNodes(fnBody.body);
                continue;
            }
            break;
        }
        if (only.type === "BlockStatement") {
            stmts = asNodes(only.body);
            continue;
        }
        if (only.type === "ExpressionStatement") {
            const expr = asNode(only.expression);
            if (
                expr &&
                (expr.type === "ArrowFunctionExpression" || expr.type === "FunctionExpression")
            ) {
                const fnBody = asNode(expr.body);
                if (fnBody && fnBody.type === "BlockStatement") {
                    stmts = asNodes(fnBody.body);
                    continue;
                }
                // `(payload) => expr` — the expression is the produced value.
                acc.returns.push(`return ${serialize(expr.body)}`);
                stmts = [];
            }
            break;
        }
        break;
    }

    for (const s of stmts) walkStatement(s);
    return acc;
};

// ──────────────────────── heuristic code reduction (fallback) ───────────────

/**
 * Parser-free reduction of a code string to its {@link CodeForm}, used only when
 * the AST parse fails (see {@link diffCode}). It scans a comment-stripped,
 * string-masked copy for returns / branch guards and splits the top-level
 * statements. It is conservative by design.
 */
const reduceCodeHeuristic = (src: string): CodeForm => {
    const clean = stripComments(src);
    const masked = maskStrings(clean);

    const returns: string[] = [];
    const conditions: string[] = [];

    // Pull out returns/throws and branch guards by scanning the masked source
    // (so keywords inside string literals are never matched) and slicing the
    // real text from `clean`.
    const keyword = /\b(return|throw|if|else\s+if|while|for|switch)\b/g;
    let match: RegExpExecArray | null;
    while ((match = keyword.exec(masked)) !== null) {
        const word = match[1].replace(/\s+/g, " ");
        if (word === "return" || word === "throw") {
            const end = findStatementEnd(masked, match.index + match[0].length);
            const expr = normaliseText(clean.slice(match.index + match[0].length, end));
            returns.push(`${word}${expr ? ` ${normaliseExpr(expr)}` : ""}`);
        } else {
            // if / else if / while / for / switch: capture the balanced guard.
            const open = masked.indexOf("(", match.index + match[0].length);
            if (open === -1) continue;
            const close = matchParen(masked, open);
            if (close === -1) continue;
            const guard = normaliseExpr(clean.slice(open + 1, close));
            conditions.push(`${word} (${guard})`);
        }
    }

    // `case X:` labels are branch guards too.
    const caseLabel = /\bcase\b([^:]*):/g;
    while ((match = caseLabel.exec(masked)) !== null) {
        conditions.push(
            `case ${normaliseExpr(clean.slice(match.index + 4, caseLabel.lastIndex - 1))}`
        );
    }

    // Remaining top-level statements: `;`-separated at the depth of the step's
    // body (so a `function (…) { … }` or `(…) => { … }` wrapper is seen
    // through), minus the control-flow and return/throw segments captured above.
    const statements = splitTopLevel(unwrapBody(clean))
        .map((s) => normaliseExpr(s))
        .filter((s) => s !== "" && !isControlOrReturn(s));

    return { returns, conditions, statements };
};

/** Diffs produced values. Any change to a return/throw is an intent conflict. */
const diffReturns = (scope: DeltaScope, a: string[], b: string[]): StepDelta[] => {
    if (arraysEqual(a, b)) return [];

    // Pure additions (the old returns survive, in order): new outcomes still
    // change behaviour, so they are conflicts, not additive-safe.
    if (isSubsequence(a, b)) {
        return added(a, b).map((value) => ({
            scope,
            kind: "return",
            element: value,
            change: "added",
            classification: "intent-conflict",
            after: value,
            reason: "A new produced value was introduced, changing what the step can return.",
        }));
    }
    if (isSubsequence(b, a)) {
        return added(b, a).map((value) => ({
            scope,
            kind: "return",
            element: value,
            change: "removed",
            classification: "intent-conflict",
            before: value,
            reason: "A produced value was removed, changing what the step returns.",
        }));
    }

    // Otherwise: values changed. Report each differing position.
    const deltas: StepDelta[] = [];
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
        if (a[i] === b[i]) continue;
        deltas.push({
            scope,
            kind: "return",
            element: a[i] ?? b[i],
            change: "changed",
            classification: "intent-conflict",
            before: a[i],
            after: b[i],
            reason: "A produced value changed.",
        });
    }
    return deltas;
};

/** Diffs branch guards. Added branches are additive; changed/removed guards conflict. */
const diffConditions = (scope: DeltaScope, a: string[], b: string[]): StepDelta[] => {
    if (arraysEqual(a, b)) return [];

    if (isSubsequence(a, b)) {
        return added(a, b).map((cond) => ({
            scope,
            kind: "condition",
            element: cond,
            change: "added",
            classification: "additive-safe",
            after: cond,
            reason: "A new branch was added; the existing branches are unchanged.",
        }));
    }
    if (isSubsequence(b, a)) {
        return added(b, a).map((cond) => ({
            scope,
            kind: "condition",
            element: cond,
            change: "removed",
            classification: "intent-conflict",
            before: cond,
            reason: "A branch was removed, which can change which path the step takes.",
        }));
    }

    const deltas: StepDelta[] = [];
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
        if (a[i] === b[i]) continue;
        deltas.push({
            scope,
            kind: "condition",
            element: a[i] ?? b[i],
            change: "changed",
            classification: "intent-conflict",
            before: a[i],
            after: b[i],
            reason: "A branch condition changed, which can change which path the step takes.",
        });
    }
    return deltas;
};

/**
 * Diffs the remaining statements. Same multiset in a different order is a
 * reorder — `no-change` when the moved statements are independent, otherwise a
 * conflict. Statements that changed value (same assignment target, different
 * expression) are conflicts; purely added statements are additive; removed
 * statements are conflicts.
 */
const diffStatements = (scope: DeltaScope, a: string[], b: string[]): StepDelta[] => {
    if (arraysEqual(a, b)) return [];

    if (sameMultiset(a, b)) {
        const dependent = hasDependentReorder(a, b);
        return [
            {
                scope,
                kind: "statement",
                element: "statement order",
                change: "reordered",
                classification: dependent ? "intent-conflict" : "no-change",
                reason: dependent
                    ? "Dependent statements were reordered, which can change the result."
                    : "Independent statements were reordered; the result is unchanged.",
            },
        ];
    }

    const removedStmts = added(b, a); // in A, not in B
    const addedStmts = added(a, b); // in B, not in A
    const deltas: StepDelta[] = [];
    const pairedRemoved = new Set<string>();
    const pairedAdded = new Set<string>();

    // Pair a removed with an added statement that assigns the same target:
    // that is a changed statement, not a remove + add.
    for (const rem of removedStmts) {
        const target = assignTarget(rem);
        if (!target) continue;
        const add = addedStmts.find(
            (candidate) => !pairedAdded.has(candidate) && assignTarget(candidate) === target
        );
        if (!add) continue;
        pairedRemoved.add(rem);
        pairedAdded.add(add);
        deltas.push({
            scope,
            kind: "statement",
            element: target,
            change: "changed",
            classification: "intent-conflict",
            before: rem,
            after: add,
            reason: `Statement for "${target}" changed, which can change the result.`,
        });
    }

    for (const rem of removedStmts) {
        if (pairedRemoved.has(rem)) continue;
        deltas.push({
            scope,
            kind: "statement",
            element: rem,
            change: "removed",
            classification: "intent-conflict",
            before: rem,
            reason: "A statement was removed, which can change the result.",
        });
    }
    for (const add of addedStmts) {
        if (pairedAdded.has(add)) continue;
        deltas.push({
            scope,
            kind: "statement",
            element: add,
            change: "added",
            classification: "additive-safe",
            after: add,
            reason: "A statement was added; it extends the step without altering existing logic.",
        });
    }

    return deltas;
};

// ─────────────────────────────── code helpers ───────────────────────────────

/** Removes `//` and block comments, leaving string/template contents intact. */
const stripComments = (src: string): string => {
    let out = "";
    let mode: "code" | "line" | "block" | "sq" | "dq" | "tmpl" = "code";
    for (let i = 0; i < src.length; i += 1) {
        const c = src[i];
        const c2 = src[i + 1];
        if (mode === "code") {
            if (c === "/" && c2 === "/") {
                mode = "line";
                i += 1;
            } else if (c === "/" && c2 === "*") {
                mode = "block";
                i += 1;
            } else if (c === "'") {
                mode = "sq";
                out += c;
            } else if (c === '"') {
                mode = "dq";
                out += c;
            } else if (c === "`") {
                mode = "tmpl";
                out += c;
            } else {
                out += c;
            }
            continue;
        }
        if (mode === "line") {
            if (c === "\n") {
                mode = "code";
                out += "\n";
            }
            continue;
        }
        if (mode === "block") {
            if (c === "*" && c2 === "/") {
                mode = "code";
                i += 1;
            }
            continue;
        }
        // string / template modes
        out += c;
        if (c === "\\") {
            out += c2 ?? "";
            i += 1;
        } else if (mode === "sq" && c === "'") mode = "code";
        else if (mode === "dq" && c === '"') mode = "code";
        else if (mode === "tmpl" && c === "`") mode = "code";
    }
    return out;
};

/** Replaces string/template contents with `x`, keeping length and quotes, for keyword scanning. */
const maskStrings = (src: string): string => {
    let out = "";
    let mode: "code" | "sq" | "dq" | "tmpl" = "code";
    for (let i = 0; i < src.length; i += 1) {
        const c = src[i];
        if (mode === "code") {
            if (c === "'") mode = "sq";
            else if (c === '"') mode = "dq";
            else if (c === "`") mode = "tmpl";
            out += c;
            continue;
        }
        if (c === "\\") {
            out += "xx";
            i += 1;
            continue;
        }
        if (mode === "sq" && c === "'") {
            mode = "code";
            out += c;
        } else if (mode === "dq" && c === '"') {
            mode = "code";
            out += c;
        } else if (mode === "tmpl" && c === "`") {
            mode = "code";
            out += c;
        } else {
            out += "x";
        }
    }
    return out;
};

/** Index just past the end of a statement starting at `from` (the matching top-level `;`, or end). */
const findStatementEnd = (masked: string, from: number): number => {
    let depth = 0;
    for (let i = from; i < masked.length; i += 1) {
        const c = masked[i];
        if (c === "(" || c === "[" || c === "{") depth += 1;
        else if (c === ")" || c === "]" || c === "}") {
            if (depth === 0) return i;
            depth -= 1;
        } else if (c === ";" && depth === 0) return i;
    }
    return masked.length;
};

/**
 * If the code is a single wrapping function / arrow / block, returns its body;
 * otherwise returns the code unchanged. Lets statement extraction see through a
 * `function (payload) { … }` or `(payload) => { … }` wrapper to the real body.
 */
const unwrapBody = (clean: string): string => {
    let src = clean.trim();
    for (let pass = 0; pass < 3; pass += 1) {
        const masked = maskStrings(src);
        const open = firstTopLevelBrace(masked);
        if (open === -1) break;
        const close = matchBrace(masked, open);
        if (close === -1) break;
        // The block must wrap everything (nothing meaningful after it)…
        if (src.slice(close + 1).trim() !== "") break;
        const header = src.slice(0, open).trim();
        // …and be a function/arrow body or a bare block — not an object literal.
        if (header !== "" && !/(\)|=>)$/.test(header)) break;
        src = src.slice(open + 1, close).trim();
    }
    return src;
};

/** Index of the first `{` at paren/bracket depth 0, or -1. */
const firstTopLevelBrace = (masked: string): number => {
    let depth = 0;
    for (let i = 0; i < masked.length; i += 1) {
        const c = masked[i];
        if (c === "(" || c === "[") depth += 1;
        else if (c === ")" || c === "]") depth = Math.max(0, depth - 1);
        else if (c === "{" && depth === 0) return i;
    }
    return -1;
};

/** Index of the `}` matching the `{` at `open`, or -1. */
const matchBrace = (masked: string, open: number): number => {
    let depth = 0;
    for (let i = open; i < masked.length; i += 1) {
        if (masked[i] === "{") depth += 1;
        else if (masked[i] === "}") {
            depth -= 1;
            if (depth === 0) return i;
        }
    }
    return -1;
};

/** Index of the `)` matching the `(` at `open`, or -1. */
const matchParen = (masked: string, open: number): number => {
    let depth = 0;
    for (let i = open; i < masked.length; i += 1) {
        if (masked[i] === "(") depth += 1;
        else if (masked[i] === ")") {
            depth -= 1;
            if (depth === 0) return i;
        }
    }
    return -1;
};

/** Splits code into `;`-separated segments at brace/paren/bracket depth 0. */
const splitTopLevel = (src: string): string[] => {
    const masked = maskStrings(src);
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < masked.length; i += 1) {
        const c = masked[i];
        if (c === "(" || c === "[" || c === "{") depth += 1;
        else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
        else if (c === ";" && depth === 0) {
            parts.push(src.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(src.slice(start));
    return parts;
};

const CONTROL_RE = /^(return|throw|if|else|while|for|switch|case|default|break|continue|\{|\})\b/;

/** True for segments already captured as a return or a control-flow header. */
const isControlOrReturn = (stmt: string): boolean =>
    CONTROL_RE.test(stmt) || stmt === "{" || stmt === "}" || /^[{}]+$/.test(stmt);

/** Collapses whitespace and trims; keeps content. */
const normaliseText = (s: string): string => s.replace(/\s+/g, " ").trim();

/** Normalises an expression: whitespace collapsed, single quotes unified to double. */
const normaliseExpr = (s: string): string =>
    normaliseText(s)
        .replace(/'([^'\\]*)'/g, '"$1"')
        .replace(/\s*([(),;:])\s*/g, "$1")
        .trim();

/** The assignment / declaration target of a statement, else null. */
const assignTarget = (stmt: string): string | null => {
    const decl = /^(?:const|let|var)\s+([$\w]+)/.exec(stmt);
    if (decl) return decl[1];
    const assign = /^([$\w]+(?:\.[$\w]+|\[[^\]]*\])*)\s*(?:\+|-|\*|\/|\|\||&&|\?\?)?=(?!=)/.exec(
        stmt
    );
    if (assign) return assign[1];
    return null;
};

/** Identifiers a statement defines (declares or assigns) and uses (reads). */
const defsAndUses = (stmt: string): { defs: Set<string>; uses: Set<string> } => {
    const defs = new Set<string>();
    const uses = new Set<string>();
    const target = assignTarget(stmt);
    const declared = /^(?:const|let|var)\s+([$\w]+)/.exec(stmt)?.[1];
    if (target) {
        const base = target.replace(/[.[].*$/, "");
        defs.add(base);
        // A member/element assignment (obj.x = …) also reads the base.
        if (target !== base) uses.add(base);
    }
    for (const id of identifiers(stmt)) {
        if (id === declared) continue; // the newly declared name is not a read
        uses.add(id);
    }
    return { defs, uses };
};

const JS_KEYWORDS = new Set([
    "const",
    "let",
    "var",
    "return",
    "throw",
    "if",
    "else",
    "while",
    "for",
    "switch",
    "case",
    "default",
    "break",
    "continue",
    "function",
    "new",
    "typeof",
    "instanceof",
    "in",
    "of",
    "true",
    "false",
    "null",
    "undefined",
    "void",
    "delete",
    "await",
    "async",
    "this",
    "class",
    "extends",
    "super",
    "yield",
    "do",
    "try",
    "catch",
    "finally",
]);

/** The non-keyword identifiers referenced in a statement. */
const identifiers = (stmt: string): Set<string> => {
    const out = new Set<string>();
    const re = /[$A-Za-z_][$\w]*/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(stmt)) !== null) {
        const id = m[0];
        // Skip property names after a dot (obj.prop → prop is not a free variable).
        if (m.index > 0 && stmt[m.index - 1] === ".") continue;
        if (JS_KEYWORDS.has(id)) continue;
        out.add(id);
    }
    return out;
};

/** Whether two statements are order-dependent (data dependence, either direction, or same target). */
const dependent = (s1: string, s2: string): boolean => {
    const a = defsAndUses(s1);
    const b = defsAndUses(s2);
    return intersects(a.defs, b.uses) || intersects(b.defs, a.uses) || intersects(a.defs, b.defs);
};

/**
 * Given two orderings of the same statement multiset, true if any pair that
 * swapped relative order is dependent (so the reorder can change the result).
 */
const hasDependentReorder = (a: string[], b: string[]): boolean => {
    const posB = new Map<string, number[]>();
    b.forEach((s, i) => {
        const list = posB.get(s);
        if (list) list.push(i);
        else posB.set(s, [i]);
    });
    // Map each occurrence in A to its matching occurrence in B, in order.
    const cursor = new Map<string, number>();
    const bIndexForA = a.map((s) => {
        const list = posB.get(s) ?? [];
        const k = cursor.get(s) ?? 0;
        cursor.set(s, k + 1);
        return list[k] ?? -1;
    });
    for (let i = 0; i < a.length; i += 1) {
        for (let j = i + 1; j < a.length; j += 1) {
            const flipped = bIndexForA[i] > bIndexForA[j];
            if (flipped && dependent(a[i], a[j])) return true;
        }
    }
    return false;
};

// ──────────────────────────────── utilities ─────────────────────────────────

const tryParseJson = (s: string | undefined): { ok: true; value: unknown } | { ok: false } => {
    if (s === undefined || s.trim() === "") return { ok: false };
    try {
        return { ok: true, value: JSON.parse(s) };
    } catch {
        return { ok: false };
    }
};

/** Flattens a JSON value to `path → stringified leaf`. Arrays index by position. */
const flatten = (value: unknown): Map<string, string> => {
    const out = new Map<string, string>();
    const walk = (node: unknown, path: string): void => {
        if (node === null || typeof node !== "object") {
            out.set(path, JSON.stringify(node));
            return;
        }
        if (Array.isArray(node)) {
            if (node.length === 0) out.set(path, "[]");
            node.forEach((item, i) => walk(item, path === "" ? `[${i}]` : `${path}[${i}]`));
            return;
        }
        const entries = Object.entries(node as Record<string, unknown>);
        if (entries.length === 0) out.set(path, "{}");
        for (const [key, child] of entries) walk(child, path === "" ? key : `${path}.${key}`);
    };
    walk(value, "");
    return out;
};

const sortedUnion = (a: Map<string, string>, b: Map<string, string>): string[] =>
    [...new Set([...a.keys(), ...b.keys()])].sort();

const arraysEqual = (a: readonly string[], b: readonly string[]): boolean =>
    a.length === b.length && a.every((v, i) => v === b[i]);

const sameMultiset = (a: readonly string[], b: readonly string[]): boolean => {
    if (a.length !== b.length) return false;
    const counts = new Map<string, number>();
    for (const v of a) counts.set(v, (counts.get(v) ?? 0) + 1);
    for (const v of b) {
        const n = counts.get(v);
        if (!n) return false;
        counts.set(v, n - 1);
    }
    return true;
};

/** True when `a` appears in `b` as a subsequence (order preserved, gaps allowed). */
const isSubsequence = (a: readonly string[], b: readonly string[]): boolean => {
    let i = 0;
    for (const v of b) {
        if (i < a.length && a[i] === v) i += 1;
    }
    return i === a.length;
};

/** The members of `b` left over after consuming one copy per member of `a` (b \ a, by multiset). */
const added = (a: readonly string[], b: readonly string[]): string[] => {
    const counts = new Map<string, number>();
    for (const v of a) counts.set(v, (counts.get(v) ?? 0) + 1);
    const out: string[] = [];
    for (const v of b) {
        const n = counts.get(v) ?? 0;
        if (n > 0) counts.set(v, n - 1);
        else out.push(v);
    }
    return out;
};

const intersects = (a: Set<string>, b: Set<string>): boolean => {
    for (const v of a) if (b.has(v)) return true;
    return false;
};
