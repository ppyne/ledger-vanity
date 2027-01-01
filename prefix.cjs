"use strict";

const RESERVED = "b2000000000000000000";

function parseSearchArgs(args, defaultThreads) {
    const caseSensitive = args.includes("--case-sensitive");
    const positional = args.filter(arg => arg !== "--case-sensitive");

    const prefix = (positional[0] || "b20000").replace(/^0x/i, "");
    const prefixLower = prefix.toLowerCase();
    const threads = Number(positional[1] || defaultThreads);

    if (positional.length > 2 ||
        !/^[0-9a-f]{1,40}$/.test(prefixLower) ||
        prefixLower.startsWith(RESERVED) ||
        !Number.isInteger(threads) ||
        threads < 1 || threads > 128) {
        throw new Error(
            "Usage: node search.cjs [prefix] [threads] [--case-sensitive]"
        );
    }

    return {
        prefix: caseSensitive ? prefix : prefixLower,
        threads,
        caseSensitive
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

module.exports = { parseSearchArgs, createPrefixMatcher };
