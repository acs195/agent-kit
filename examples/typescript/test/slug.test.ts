import assert from "node:assert/strict";
import { test } from "node:test";
import { slugify } from "../src/slug.ts";

test("joins words with hyphens", () => {
	assert.equal(slugify("Hello World"), "hello-world");
});

test("drops accents rather than the letters", () => {
	assert.equal(slugify("Año Nuevo en Córdoba"), "ano-nuevo-en-cordoba");
});

test("trims punctuation at both ends", () => {
	assert.equal(slugify("  ¿Qué tal?  "), "que-tal");
});
