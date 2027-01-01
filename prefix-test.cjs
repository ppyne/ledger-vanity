"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseSearchArgs, createPrefixMatcher } = require("./prefix.cjs");

// Published EIP-55 example, with both upper- and lowercase letters.
const fixture = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
const raw = fixture.slice(2).toLowerCase();

function fixtureChecksum(address) {
    assert.equal(address, "0x" + raw);
    return fixture;
}

test("defaults and case-insensitive normalization", () => {
    assert.deepEqual(parseSearchArgs([], 8), {
        prefix: "b20000", threads: 8, caseSensitive: false
    });
    assert.deepEqual(parseSearchArgs(["0XFB69", "4"], 8), {
        prefix: "fb69", threads: 4, caseSensitive: false
    });
});

test("case-sensitive flag preserves prefix case", () => {
    assert.deepEqual(parseSearchArgs(["0xfB69", "4", "--case-sensitive"], 8), {
        prefix: "fB69", threads: 4, caseSensitive: true
    });
    assert.deepEqual(parseSearchArgs(["--case-sensitive", "0XFb"], 8), {
        prefix: "Fb", threads: 8, caseSensitive: true
    });
});

test("invalid arguments and reserved prefixes are rejected", () => {
    for (const args of [
        ["0x"], ["xyz"], ["a".repeat(41)], ["B2000000000000000000"],
        ["ab", "0"], ["ab", "129"], ["ab", "1.5"], ["ab", "nope"],
        ["ab", "8", "--unknown"], ["ab", "8", "extra"]
    ]) {
        assert.throws(() => parseSearchArgs(args, 8), /Usage:/);
    }
});

test("case-insensitive matcher returns checksummed address", () => {
    assert.equal(createPrefixMatcher("FB69", false, fixtureChecksum)(raw), fixture);
});

test("case-sensitive matcher accepts only the actual EIP-55 capitalization", () => {
    assert.equal(createPrefixMatcher("fB69", true, fixtureChecksum)(raw), fixture);
    assert.equal(createPrefixMatcher("fb69", true, fixtureChecksum)(raw), null);
    assert.equal(createPrefixMatcher("Fb69", true, fixtureChecksum)(raw), null);
    assert.equal(createPrefixMatcher(fixture.slice(2), true, fixtureChecksum)(raw), fixture);
});

test("nonmatches and reserved addresses skip checksum calculation", () => {
    const unexpected = () => assert.fail("checksum must not be called");
    assert.equal(createPrefixMatcher("dead", true, unexpected)(raw), null);
    assert.equal(createPrefixMatcher("b2", false, unexpected)(
        "b2000000000000000000" + "0".repeat(20)
    ), null);
});

test("numeric prefixes work in either mode", () => {
    const numeric = "1234" + "0".repeat(36);
    for (const mode of [false, true]) {
        assert.equal(createPrefixMatcher("1234", mode, x => x)(numeric), "0x" + numeric);
    }
});
