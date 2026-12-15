// Which group ids of key 57 an object is filed under in play: each is read as
// atoi reads it into 16 bits, and only ids up to 9999 are filed.
// [gdp GameObject::loadGroupsFromString, gd-ida-decomp.cpp:170085-170146;
//  GJBaseGameLayer::addToGroup :423210-423227]

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseObject } from "../src/level/decode";

function groupsOf(key57: string): number[] {
  const o = parseObject(`1,1,2,300,3,300,57,${key57}`, 0);
  assert.ok(o);
  return o.groups;
}

test("ids from 1 to 9999 are kept, in order and with repeats", () => {
  assert.deepEqual(groupsOf("5.12.5.9999.1"), [5, 12, 5, 9999, 1]);
});

test("an id above 9999 is in no group", () => {
  assert.deepEqual(groupsOf("3.10000.12000.4"), [3, 4]);
});

test("an id is read as far as its leading digits go", () => {
  assert.deepEqual(groupsOf("5a.1e3.x7"), [5, 1]);
});

test("an id past 16 bits wraps before it is filed", () => {
  // 70000 - 65536 = 4464; 40000 wraps below 0 and is left out.
  assert.deepEqual(groupsOf("70000.40000"), [4464]);
});

test("0 and below are left out", () => {
  assert.deepEqual(groupsOf("0.-3.8"), [8]);
});

// Only the first 10 places are read back, whatever they hold.
// [gdp GameObject::getGroupID :169591-169601; GJBaseGameLayer::addToGroups
//  :422842-422848]
test("an object is in the groups of its first 10 places only", () => {
  assert.deepEqual(groupsOf("1.2.3.4.5.6.7.8.9.10.11.12"), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("an empty, 0 or out-of-range place still uses one of the 10", () => {
  assert.deepEqual(groupsOf("1..0.10000.5.6.7.8.9.10.11"), [1, 5, 6, 7, 8, 9, 10]);
});

test("65537 wraps to 1 and 7x reads 7", () => {
  assert.deepEqual(groupsOf("65537.7x"), [1, 7]);
});
