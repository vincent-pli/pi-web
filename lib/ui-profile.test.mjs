import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { resolveUiProfile, UI_PROFILE_STORAGE_KEY } = await jiti.import("./ui-profile.ts");

test("defaults to simple with no hint", () => {
  assert.equal(resolveUiProfile("", null), "simple");
  assert.equal(resolveUiProfile("?theme=dark", null), "simple");
});

test("a ?ui= in the URL wins over the remembered value", () => {
  assert.equal(resolveUiProfile("?ui=full", "simple"), "full");
  assert.equal(resolveUiProfile("?ui=simple", "full"), "simple");
  assert.equal(resolveUiProfile("/?x=1&ui=full", "simple"), "full");
});

test("falls back to the remembered value when the URL is silent", () => {
  assert.equal(resolveUiProfile("", "full"), "full");
  assert.equal(resolveUiProfile("", "simple"), "simple");
});

test("an invalid ?ui= or remembered value falls to the remembered value, then the default", () => {
  assert.equal(resolveUiProfile("?ui=bogus", "full"), "full");
  assert.equal(resolveUiProfile("?ui=bogus", "bogus"), "simple");
  // The choice is exact and lowercase: a typed ?ui=FULL is not a choice.
  assert.equal(resolveUiProfile("?ui=FULL", null), "simple");
});

test("the remembered-value key is stable", () => {
  assert.equal(UI_PROFILE_STORAGE_KEY, "pi-web:ui-profile");
});
