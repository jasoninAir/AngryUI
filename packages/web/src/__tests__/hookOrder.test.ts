import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';

const WEB_SRC = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'components',
);

/** Recursively collects the .tsx files under a directory. */
function collectTsx(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsx(full));
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

/**
 * Finds hooks that are called after the component has already returned.
 *
 * React runs hooks in the order they are called, so a hook below an early
 * return runs only once the component has a snapshot — the hook count changes
 * between renders and React tears the tree down. It is a runtime failure that
 * neither the type checker nor the unit tests see.
 */
function hooksAfterEarlyReturn(file: string): string[] {
  const source = fs.readFileSync(file, 'utf8');
  const parsed = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const problems: string[] = [];

  const visitComponent = (node: ts.FunctionDeclaration) => {
    if (!node.body) return;
    let firstReturn = Number.POSITIVE_INFINITY;
    const hooks: { name: string; pos: number }[] = [];

    const walk = (n: ts.Node, inNestedFn: boolean) => {
      if (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n)) {
        if (n !== node) return; // nested functions have their own hook scope
      }
      if (ts.isReturnStatement(n) && !inNestedFn) {
        firstReturn = Math.min(firstReturn, n.getStart(parsed));
      }
      if (
        ts.isCallExpression(n) &&
        ts.isIdentifier(n.expression) &&
        /^use[A-Z]/.test(n.expression.text)
      ) {
        hooks.push({ name: n.expression.text, pos: n.getStart(parsed) });
      }
      ts.forEachChild(n, (child) => walk(child, inNestedFn));
    };

    walk(node.body, false);
    for (const hook of hooks) {
      if (hook.pos > firstReturn) {
        problems.push(`${node.name?.text ?? 'component'}: ${hook.name}() after an early return`);
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name && /^[A-Z]/.test(node.name.text)) {
      visitComponent(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);

  return problems;
}

describe('React hook order', () => {
  const files = collectTsx(WEB_SRC);
  it('finds the component files to check', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  for (const file of files) {
    const rel = path.relative(WEB_SRC, file);
    it(`${rel} has no hook below an early return`, () => {
      expect(hooksAfterEarlyReturn(file)).toEqual([]);
    });
  }
});
