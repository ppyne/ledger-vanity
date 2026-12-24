
"use strict";

const HID = require("node-hid");
const ecc = require("tiny-secp256k1");
const { BIP32Factory } = require("bip32");
const { computeAddress } = require("ethers");

const bip32 = BIP32Factory(ecc);

const CHANNEL = 0x0101;
const TAG = 0x05;
const PACKET_SIZE = 64;
const LEDGER_VENDOR_ID = 0x2c97;

// Find the Ledger APDU interface.
function openLedger() {
    const devices = HID.devices().filter(d =>
        d.vendorId === LEDGER_VENDOR_ID &&
        d.usagePage === 0xffa0
    );

    if (devices.length !== 1)
        throw new Error(
            "Expected one Ledger, found " + devices.length
        );

    console.log("Ledger detected:", devices[0].product);

    return new HID.HID(devices[0].path);
}

// Send a single-frame APDU and receive its reply.
function exchange(device, apdu) {
    if (apdu.length > 57)
        throw new Error("APDU too long");

    const packet = Buffer.alloc(PACKET_SIZE);

    packet.writeUInt16BE(CHANNEL, 0);
    packet[2] = TAG;
    packet.writeUInt16BE(0, 3);
    packet.writeUInt16BE(apdu.length, 5);
    apdu.copy(packet, 7);

    // Prepend HID report ID.
    device.write([0, ...packet]);

    let result = Buffer.alloc(0);
    let expected = 0;
    let sequence = 0;

    do {
        let reply = Buffer.from(
            device.readTimeout(120000)
        );

        if (reply.length === 65 && reply[0] === 0)
            reply = reply.subarray(1);

        if (reply.length !== PACKET_SIZE)
            throw new Error("Invalid HID reply or timeout");

        if (reply.readUInt16BE(0) !== CHANNEL ||
            reply[2] !== TAG ||
            reply.readUInt16BE(3) !== sequence)
            throw new Error("Invalid HID frame");

        let offset = 5;

        if (sequence === 0) {
            expected = reply.readUInt16BE(5);
            offset = 7;

            if (expected < 2 || expected > 512)
                throw new Error("Invalid reply length");
        }

        result = Buffer.concat([
            result, reply.subarray(offset)
        ]);

        sequence++;

    } while (result.length < expected);

    result = result.subarray(0, expected);

    const status = result.readUInt16BE(expected - 2);

    if (status !== 0x9000)
        throw new Error(
            "Ledger status: 0x" + status.toString(16)
        );

    return result.subarray(0, expected - 2);
}

// GET ETH PUBLIC KEY: E0 02.
// This command retrieves public data only.
function getAddress(device, path, display, chainCode) {
    const data = Buffer.alloc(1 + 4 * path.length);

    data[0] = path.length;

    path.forEach((value, i) =>
        data.writeUInt32BE(value, 1 + 4 * i)
    );

    const apdu = Buffer.concat([
        Buffer.from([
            0xe0, 0x02,
            display ? 1 : 0,
            chainCode ? 1 : 0,
            data.length
        ]),
        data
    ]);

    const reply = exchange(device, apdu);

    const keyLength = reply[0];

    if (keyLength !== 65 && keyLength !== 33)
        throw new Error("Invalid public key length");

    const publicKey = reply.subarray(1, 1 + keyLength);
    const addressLength = reply[1 + keyLength];
    const start = 2 + keyLength;
    const end = start + addressLength;
    const expectedLength = end + (chainCode ? 32 : 0);

    if (addressLength !== 40 ||
        reply.length !== expectedLength)
        throw new Error("Invalid address response");

    const address = "0x" +
        reply.subarray(start, end).toString("ascii");

    if (!/^0x[0-9a-fA-F]{40}$/.test(address))
        throw new Error("Invalid Ethereum address");

    return {
        publicKey,
        address,
        chainCode: chainCode
            ? reply.subarray(end, end + 32)
            : null
    };
}

function signTestMessage(device, path) {
    const { randomBytes } = require("node:crypto");
    const { verifyMessage } = require("ethers");

    const message = "Vanity local test " +
        randomBytes(4).toString("hex");

    const bytes = Buffer.from(message, "utf8");

    const data = Buffer.alloc(
        1 + 4 * path.length + 4 + bytes.length
    );

    data[0] = path.length;

    path.forEach((value, i) =>
        data.writeUInt32BE(value, 1 + 4 * i)
    );

    const offset = 1 + 4 * path.length;

    data.writeUInt32BE(bytes.length, offset);
    bytes.copy(data, offset + 4);

    // SIGN PERSONAL MESSAGE (EIP-191).
    const apdu = Buffer.concat([
        Buffer.from([
            0xe0, 0x08, 0x00, 0x00, data.length
        ]),
        data
    ]);

    console.log("Message:", message);
    console.log("Verify the message on your Ledger");

    const reply = exchange(device, apdu);

    if (reply.length !== 65)
        throw new Error("Invalid signature length");

    const signature = {
        v: reply[0],
        r: "0x" + reply.subarray(1, 33).toString("hex"),
        s: "0x" + reply.subarray(33, 65).toString("hex")
    };

    return verifyMessage(message, signature);
}

function main() {
    // m/44'/60'/0'/0
    const parentPath = [
        0x8000002c,
        0x8000003c,
        0x80000000,
        0
    ];

    const argument = process.argv[2] ?? "0";
    const index = Number(argument);

    if (!/^[0-9]+$/.test(argument) || !Number.isInteger(index) || index >= 0x80000000)
        throw new Error("Usage: node sign-test.cjs <index 0..2147483647>");
    const childPath = [...parentPath, index];

    const device = openLedger();

    try {
        const parent = getAddress(
            device, parentPath, false, true
        );

        console.log("Extended public key retrieved");

        const compressedKey = ecc.pointCompress(
            parent.publicKey, true
        );

        const node = bip32.fromPublicKey(
            compressedKey, parent.chainCode
        );

        const child = node.derive(index);

        const localAddress = computeAddress(
            "0x" + Buffer.from(child.publicKey)
                .toString("hex")
        );

        console.log("Path: m/44'/60'/0'/0/" + index);
        console.log("Local address: ", localAddress);

        console.log("Verify the address on your Ledger");

        const remote = getAddress(
            device, childPath, true, false
        );

        console.log("Ledger address:", remote.address);

        const match =
            localAddress.toLowerCase() ===
            remote.address.toLowerCase();

        console.log(match ? "MATCH: OK" : "MISMATCH");

	if (!match)
	    throw new Error("Address mismatch");

	const recoveredAddress = signTestMessage(
	    device, childPath
	);

	console.log("Recovered address:", recoveredAddress);

	const verified =
	    recoveredAddress.toLowerCase() ===
	    localAddress.toLowerCase();

	console.log(
	    verified ? "SIGNATURE: VALID" : "SIGNATURE: INVALID"
	);

        if (!verified)
            process.exitCode = 1;

    } finally {
        device.close();
    }
}

try {
    main();
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}

