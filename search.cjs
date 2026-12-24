
"use strict";

const {
    Worker,
    isMainThread,
    parentPort,
    workerData
} = require("node:worker_threads");

const os = require("node:os");
const ecc = require("tiny-secp256k1");
const { BIP32Factory } = require("bip32");

const {
    keccak256,
    getAddress: checksumAddress
} = require("ethers");

const bip32 = BIP32Factory(ecc);

const BASE_PATH = "m/44'/60'/0'/0";
const LIMIT = 0x80000000;
const RESERVED = "b2000000000000000000";

if (!isMainThread) {
    const {
        publicKey, chainCode,
        prefix, start, step
    } = workerData;

    const root = bip32.fromPublicKey(
        Buffer.from(publicKey, "hex"),
        Buffer.from(chainCode, "hex")
    );

    let count = 0;

    for (let i = start; i < LIMIT; i += step) {
        const child = root.derive(i);

        if (child.index !== i)
            continue;

        const uncompressed = ecc.pointCompress(
            child.publicKey, false
        );

        const address = keccak256(
            uncompressed.subarray(1)
        ).slice(-40);

        count++;

        if (address.startsWith(prefix) &&
            !address.startsWith(RESERVED)) {

            parentPort.postMessage({
                found: true,
                index: i,
                address: checksumAddress("0x" + address)
            });

            break;
        }

        if (count === 4096) {
            parentPort.postMessage({ count });
            count = 0;
        }
    }

    if (count)
        parentPort.postMessage({ count });

} else {
    const { openLedger, getAddress } =
        require("./test.cjs");

    const prefix = (process.argv[2] || "b20000")
        .toLowerCase().replace(/^0x/, "");

    const threads = Number(
        process.argv[3] || os.availableParallelism()
    );

    if (!/^[0-9a-f]{1,40}$/.test(prefix) ||
        prefix.startsWith(RESERVED) ||
        !Number.isInteger(threads) ||
        threads < 1 || threads > 128) {
        throw new Error("Invalid prefix or thread count");
    }

    const device = openLedger();
    let parent;

    try {
        parent = getAddress(
            device,
            [0x8000002c, 0x8000003c, 0x80000000, 0],
            false, true
        );
    } finally {
        device.close();
    }

    const publicKey = Buffer.from(
        ecc.pointCompress(parent.publicKey, true)
    ).toString("hex");

    const chainCode = parent.chainCode.toString("hex");

    console.log("Public key retrieved.");
    console.log("You can now disconnect your Ledger.");
    console.log("Prefix: 0x" + prefix);
    console.log("Threads:", threads);

    const workers = [];
    const started = Date.now();

    let tested = 0;
    let finished = false;

    const timer = setInterval(() => {
        const seconds = (Date.now() - started) / 1000;
        const rate = Math.round(tested / seconds);

        process.stdout.write(
            "\rTested: " + tested.toLocaleString("en-US") +
            " | " + rate.toLocaleString("en-US") +
            " addresses/s   "
        );
    }, 1000);

    function stop() {
        finished = true;
        clearInterval(timer);

        for (const worker of workers)
            worker.terminate();
    }

    process.on("SIGINT", () => {
        stop();
        console.log("\nSearch interrupted.");
    });

    let remaining = threads;

    for (let i = 0; i < threads; i++) {
        const worker = new Worker(__filename, {
            workerData: {
                publicKey, chainCode, prefix,
                start: i,
                step: threads
            }
        });

        workers.push(worker);

        worker.on("message", msg => {
            if (finished)
                return;

            if (msg.count)
                tested += msg.count;

            if (msg.found) {
                stop();

                console.log("\n\nMATCH FOUND!");
                console.log("Address:", msg.address);
                console.log(
                    "Path:", BASE_PATH + "/" + msg.index
                );
                console.log(
                    "Elapsed:",
                    ((Date.now() - started) / 1000)
                        .toFixed(2) + " seconds"
                );
            }
        });

        worker.on("error", err => {
            if (!finished) {
                stop();
                console.error("\nWorker error:", err.message);
                process.exitCode = 1;
            }
        });

        worker.on("exit", () => {
            remaining--;

            if (remaining === 0 && !finished) {
                clearInterval(timer);
                console.log("\nSearch space exhausted.");
            }
        });
    }
}

