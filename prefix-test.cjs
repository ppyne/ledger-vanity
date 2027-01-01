"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseSearchArgs, createPrefixMatcher, createRegexMatcher } =
    require("./prefix.cjs");

// Published EIP-55 example, with both upper- and lowercase letters.
const fixture = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
const raw = fixture.slice(2).toLowerCase();

function fixtureChecksum(address) {
    assert.equal(address, "0x" + raw);
    return fixture;
}

test("defaults and case-insensitive normalization", () => {
    assert.deepEqual(parseSearchArgs([], 8), {
        prefix: "b20000", threads: 8, caseSensitive: false, regex: false
    });
    assert.deepEqual(parseSearchArgs(["0XFB69", "4"], 8), {
        prefix: "fb69", threads: 4, caseSensitive: false, regex: false
    });
});

test("case-sensitive flag preserves prefix case", () => {
    assert.deepEqual(parseSearchArgs(["0xfB69", "4", "--case-sensitive"], 8), {
        prefix: "fB69", threads: 4, caseSensitive: true, regex: false
    });
    assert.deepEqual(parseSearchArgs(["--case-sensitive", "0XFb"], 8), {
        prefix: "Fb", threads: 8, caseSensitive: true, regex: false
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

test("regex arguments preserve source and combine with case-sensitive mode", () => {
    assert.deepEqual(parseSearchArgs(["^dead.*beef$", "8", "--regex"], 4), {
        prefix: "^dead.*beef$", threads: 8, caseSensitive: false, regex: true
    });
    assert.deepEqual(parseSearchArgs(["--regex", "--case-sensitive", "^DeAd.*BeEf$"], 4), {
        prefix: "^DeAd.*BeEf$", threads: 4, caseSensitive: true, regex: true
    });
    assert.equal(parseSearchArgs(["^0x", "--regex"], 4).prefix, "^0x");
    assert.equal(parseSearchArgs(["(.)\\1{7}", "--regex"], 4).prefix, "(.)\\1{7}");
    assert.throws(() => parseSearchArgs(["--regex"], 4), /pattern is required/);
    assert.throws(() => parseSearchArgs(["", "--regex"], 4), /pattern is required/);
    assert.throws(() => parseSearchArgs(["[", "--regex"], 4), /Invalid regular expression/);
    assert.throws(() => parseSearchArgs(["^dead", "8", "--regex", "--unknown"], 4), /Usage:/);
});

test("regex supports anchors, suffixes, alternation and unanchored substrings", () => {
    for (const pattern of ["^FB69.*D359$", "d359$", "^(dead|fb69)", "ce92", "^.{40}$"]) {
        assert.equal(createRegexMatcher(pattern, false, fixtureChecksum)(raw), fixture);
    }
    const unexpected = () => assert.fail("checksum must not be called");
    for (const pattern of ["^0x", "^dead", "d3590$", "^.{42}$"]) {
        assert.equal(createRegexMatcher(pattern, false, unexpected)(raw), null);
    }
});

test("regex matches prefix and suffix with exact EIP-55 case", () => {
    assert.equal(createRegexMatcher("^fB69.*d359$", true, fixtureChecksum)(raw), fixture);
    assert.equal(createRegexMatcher("^FB69.*d359$", true, fixtureChecksum)(raw), null);
    assert.equal(createRegexMatcher("^fB69.*D359$", true, fixtureChecksum)(raw), null);

    const body = "dead" + "0".repeat(32) + "beef";
    assert.equal(createRegexMatcher("^dead.*beef$", false, x => x)(body), "0x" + body);
    assert.equal(createRegexMatcher("^dead.*beef$", false, x => x)("beef" + "0".repeat(32) + "dead"), null);
});

test("simple sensitive regex uses a safe case-insensitive prefilter", () => {
    const unexpected = () => assert.fail("checksum must not be called");
    assert.equal(createRegexMatcher("^dead.*beef$", true, unexpected)(raw), null);
    assert.equal(createRegexMatcher("^fB69.*d359$", true, fixtureChecksum)(raw), fixture);
});

test("complex sensitive regex must not use a case-insensitive prefilter", () => {
    // Both would incorrectly fail if tested on lowercase input with the i flag.
    assert.equal(createRegexMatcher("^(?!fb)fB", true, fixtureChecksum)(raw), fixture);
    assert.equal(createRegexMatcher("^.[^b]", true, fixtureChecksum)(raw), fixture);
});

test("regex supports backreferences and quantifiers", () => {
    const repeated = "a".repeat(8) + "0123456789".repeat(3) + "01";
    assert.equal(createRegexMatcher("(.)\\1{7}", false, x => x)(repeated), "0x" + repeated);
    const blocks = "12341234" + "0".repeat(32);
    assert.equal(createRegexMatcher("^([0-9a-f]{4})\\1", false, x => x)(blocks), "0x" + blocks);
});

test("reserved addresses remain excluded in both regex modes", () => {
    const unexpected = () => assert.fail("checksum must not be called");
    const reserved = "b2000000000000000000" + "0".repeat(20);
    for (const mode of [false, true]) {
        assert.equal(createRegexMatcher(".*", mode, unexpected)(reserved), null);
    }
});
