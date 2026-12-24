import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TerminalColorMode } from '@earendil-works/pi-tui';
import { CARD_ROLES, type CardRole } from '../../../../src/appearance/card-roles.ts';
import { compileStyleAnsi, type AnsiStyle } from '../../../../src/appearance/style-ansi.ts';
import type { ConcreteStyle } from '../../../../src/appearance/style-materialization.ts';
import { compileCardStyles } from '../../../../src/rendering/card-styles.ts';
import { DataBudget, type DataCharge } from '../../../../src/resources/data-budget.ts';

const rgb = (seed: number) => Object.freeze({ kind: 'rgb' as const, r: seed, g: seed + 1, b: seed + 2 });
const style = (foreground: number, background: number): ConcreteStyle => Object.freeze({ foreground: rgb(foreground), background: rgb(background), attributes: 0 });

function makeRoles(): Record<CardRole, ConcreteStyle> {
  const roles = {} as Record<CardRole, ConcreteStyle>;
  CARD_ROLES.forEach((role, index) => { roles[role] = style(index + 1, index + 41); });
  roles.addedCode = style(101, 141);
  roles.removedCode = style(102, 142);
  roles.contextCode = style(103, 143);
  return roles;
}

function makePreparedRoles(): Record<CardRole, AnsiStyle> {
  return Object.fromEntries(CARD_ROLES.map(role => [role, Object.freeze({ open: `prepared:${role}`, close: `close:${role}` })])) as Record<CardRole, AnsiStyle>;
}

function funded(budget: DataBudget, observed: (count: number) => void = () => {}) {
  return (count: number) => {
    observed(count);
    const grant = budget.reserve(1);
    assert.ok(grant);
    try { return grant.consume(1); } finally { grant.close(); }
  };
}

test('structural roles and group comment stay normal-only while a shared role literal keeps four surfaces', () => {
  const roles = makeRoles(), prepared = makePreparedRoles(), literal = roles.code, other = style(190, 220), comment = style(201, 231);
  let roleReads = 0, commentReads = 0, readsAtReserve = -1, commentReadsAtReserve = -1, enumeratedAtReserve = -1;
  const observedRoles = new Proxy(roles, { get(target, key, receiver) {
    if (typeof key === 'string' && (CARD_ROLES as readonly string[]).includes(key)) roleReads++;
    return Reflect.get(target, key, receiver) as ConcreteStyle;
  } });
  const observedComment = new Proxy(comment, { get(target, key, receiver) {
    commentReads++;
    return Reflect.get(target, key, receiver) as ConcreteStyle[keyof ConcreteStyle];
  } });
  const budget = new DataBudget(10);
  const stage = compileCardStyles(observedRoles, consume => { consume(literal); consume(other); return true; }, 'truecolor', funded(budget, count => {
    enumeratedAtReserve = count; readsAtReserve = roleReads; commentReadsAtReserve = commentReads;
  }), prepared, observedComment);
  assert.ok(stage);
  try {
    assert.equal(enumeratedAtReserve, 2, 'the reservation counts range literals before sharing');
    assert.equal(readsAtReserve, 0, 'structural roles are not read or compiled before the grant');
    assert.equal(commentReadsAtReserve, 0, 'the optional comment is not compiled before the grant');
    assert.equal(stage.table.size, 2, 'only distinct range literals receive four-surface table entries');
    assert.equal(new Set(stage.table.values()).size, 2, 'the table contains two materialized four-surface entries');
    assert.equal(stage.roles.code, prepared.code);
    const shared = stage.table.get(literal)!;
    assert.equal(shared.normal, stage.roles.code, 'a role reused as a literal preserves its prepared normal style identity');
    assert.deepEqual(Object.keys(shared).sort(), ['added', 'context', 'normal', 'removed']);
    assert.equal(shared.added.open, compileStyleAnsi({ ...literal, background: roles.addedCode.background }, 'truecolor').open);
    assert.equal(shared.removed.open, compileStyleAnsi({ ...literal, background: roles.removedCode.background }, 'truecolor').open);
    assert.equal(shared.context.open, compileStyleAnsi({ ...literal, background: roles.contextCode.background }, 'truecolor').open);
    const groupComment = stage.comment;
    assert.ok(groupComment, 'the optional group comment has a separately compiled normal style');
    assert.equal(groupComment.open, compileStyleAnsi(comment, 'truecolor').open);
    assert.equal(stage.table.has(comment), false, 'the group comment is not retained as a four-surface literal');
  } finally { stage.charge.release(); }
});
test('unprepared structural roles and group comment compile normal-only', () => {
  const roles = makeRoles(), comment = style(201, 231), reads = new Map<CardRole, number>();
  const observedRoles = {} as Record<CardRole, ConcreteStyle>;
  for (const role of CARD_ROLES) {
    reads.set(role, 0);
    observedRoles[role] = new Proxy(roles[role], { get(target, key, receiver) {
      if (key === 'foreground' || key === 'background' || key === 'attributes') reads.set(role, reads.get(role)! + 1);
      return Reflect.get(target, key, receiver) as ConcreteStyle[keyof ConcreteStyle];
    } });
  }
  const literal = observedRoles.code;
  let commentReads = 0;
  const observedComment = new Proxy(comment, { get(target, key, receiver) {
    if (key === 'foreground' || key === 'background' || key === 'attributes') commentReads++;
    return Reflect.get(target, key, receiver) as ConcreteStyle[keyof ConcreteStyle];
  } });
  const expectedFrameReads = (() => {
    let count = 0;
    const observed = new Proxy(roles.frame, { get(target, key, receiver) {
      if (key === 'foreground' || key === 'background' || key === 'attributes') count++;
      return Reflect.get(target, key, receiver) as ConcreteStyle[keyof ConcreteStyle];
    } });
    compileStyleAnsi(observed, 'truecolor');
    return count;
  })();
  const budget = new DataBudget(10);
  const stage = compileCardStyles(observedRoles, consume => { consume(literal); return true; }, 'truecolor', funded(budget), undefined, observedComment);
  assert.ok(stage);
  try {
    assert.equal(stage.table.size, 1, 'structural roles and the group comment are absent from the four-surface literal table');
    assert.equal(stage.roles.code, stage.table.get(literal)!.normal, 'a structural role reused as a literal shares that literal normal style');
    assert.equal(stage.roles.frame.open, compileStyleAnsi(roles.frame, 'truecolor').open);
    assert.equal(reads.get('frame'), expectedFrameReads, 'a structural-only role is compiled once, not once per diff surface');
    assert.equal(commentReads, expectedFrameReads, 'the optional comment is compiled once as normal paint');
    assert.equal(stage.comment?.open, compileStyleAnsi(comment, 'truecolor').open);
  } finally { stage.charge.release(); }
});

test('detached native literal values share one materialization after each literal is charged', () => {
  const roles = makeRoles(), first = style(170, 210), second = style(170, 210), budget = new DataBudget(10);
  let enumeratedAtReserve = -1;
  const stage = compileCardStyles(roles, consume => { consume(first, true); consume(second, true); return true; }, 'truecolor',
    funded(budget, count => { enumeratedAtReserve = count; }));
  assert.ok(stage);
  try {
    assert.equal(enumeratedAtReserve, 2, 'both range literals are charged before detached-value sharing');
    assert.equal(stage.table.size, 2, 'both detached style identities remain addressable');
    assert.equal(stage.table.get(first), stage.table.get(second), 'equal detached-native values reuse one four-surface entry');
    assert.equal(new Set(stage.table.values()).size, 1, 'only one four-surface entry was materialized');
  } finally { stage.charge.release(); }
});

test('a refused style grant returns before reading structural roles or the optional comment', () => {
  const roles = makeRoles(), comment = style(201, 231), literal = style(190, 220);
  let roleReads = 0, commentReads = 0, enumeratedAtReserve = -1;
  const observedRoles = new Proxy(roles, { get(target, key, receiver) {
    if (typeof key === 'string' && (CARD_ROLES as readonly string[]).includes(key)) roleReads++;
    return Reflect.get(target, key, receiver) as ConcreteStyle;
  } });
  const observedComment = new Proxy(comment, { get(target, key, receiver) {
    commentReads++;
    return Reflect.get(target, key, receiver) as ConcreteStyle[keyof ConcreteStyle];
  } });
  const stage = compileCardStyles(observedRoles, consume => { consume(literal); return true; }, 'truecolor', count => {
    enumeratedAtReserve = count;
    assert.equal(roleReads, 0); assert.equal(commentReads, 0);
    return undefined;
  }, undefined, observedComment);
  assert.equal(stage, undefined);
  assert.equal(enumeratedAtReserve, 1);
  assert.equal(roleReads, 0);
  assert.equal(commentReads, 0);
});
