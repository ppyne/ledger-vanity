"use strict";

const RESERVED = "b2000000000000000000";

function parseSearchArgs(args, defaultThreads) {
    const caseSensitive = args.includes("--case-sensitive");
    const regex = args.includes("--regex");
    const positional = args.filter(arg =>
        arg !== "--case-sensitive" && arg !== "--regex"
    );

    const threads = Number(positional[1] || defaultThreads);
    const usage = "Usage: node search.cjs [prefix|pattern] [threads] " +
        "[--case-sensitive] [--regex]";

    if (positional.length > 2 ||
        positional.some(arg => arg.startsWith("--")) ||
        !Number.isInteger(threads) ||
        threads < 1 || threads > 128) {
        throw new Error(usage);
    }

    if (regex) {
        if (!positional[0])
            throw new Error(usage + " (a regex pattern is required)");

        const pattern = positional[0];

        // Validate before opening the Ledger. Preserve the regex source verbatim.
        try {
            new RegExp(pattern, caseSensitive ? "" : "i");
        } catch (error) {
            throw new Error("Invalid regular expression: " + error.message);
        }

        return { prefix: pattern, threads, caseSensitive, regex };
    }

    const prefix = (positional[0] || "b20000").replace(/^0x/i, "");
    const prefixLower = prefix.toLowerCase();

    if (!/^[0-9a-f]{1,40}$/.test(prefixLower) ||
        prefixLower.startsWith(RESERVED)) {
        throw new Error(usage);
    }

    return {
        prefix: caseSensitive ? prefix : prefixLower,
        threads,
        caseSensitive,
        regex
    };
}

// The input address is the lowercase 40-character Keccak-derived hex string.
function createPrefixMatcher(prefix, caseSensitive, checksumAddress) {
    const prefixLower = prefix.toLowerCase();

    return function match(address) {
        if (!address.startsWith(prefixLower) ||
            address.startsWith(RESERVED)) {
            return null;
        }

        // Calculate the EIP-55 checksum only for hexadecimal prefix matches.
        const checksummed = checksumAddress("0x" + address);

        if (caseSensitive && !checksummed.slice(2).startsWith(prefix)) {
            return null;
        }

        return checksummed;
    };
}

// Match the 40-character address body, not the "0x" prefix.
function createRegexMatcher(pattern, caseSensitive, checksumAddress) {
    const expression = new RegExp(pattern, caseSensitive ? "" : "i");

    // For a conservative subset of regex syntax (hex literals, anchors, dot,
    // and simple quantifiers), ignoring case can only broaden a match.
    // Negations, lookarounds, backreferences, escapes and other constructs
    // are intentionally not prefiltered: they may change meaning with "i".
    const prefilter = caseSensitive && /^[0-9a-fA-F.^$*+?]+$/.test(pattern)
        ? new RegExp(pattern, "i")
        : null;

    return function match(address) {
        if (address.startsWith(RESERVED))
            return null;

        if (!caseSensitive) {
            return expression.test(address)
                ? checksumAddress("0x" + address)
                : null;
        }

        if (prefilter && !prefilter.test(address))
            return null;

        const checksummed = checksumAddress("0x" + address);

        return expression.test(checksummed.slice(2))
            ? checksummed
            : null;
    };
}

module.exports = { parseSearchArgs, createPrefixMatcher, createRegexMatcher };
