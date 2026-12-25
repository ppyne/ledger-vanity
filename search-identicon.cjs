"use strict";

// Headless compatibility with ethereum/blockies' default 8x8 renderer.
// Algorithm reference: https://github.com/ethereum/blockies/blob/master/blockies.js
// Its historical xorshift, signed shifts and 2^31 divisor are intentional.
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const os = require("node:os");

const BASE_PATH = "m/44'/60'/0'/0";
const LIMIT = 0x80000000;
const RESERVED = "b2000000000000000000";

const PATTERNS = {
    face: ["00111100","01000010","10100101","10000001","10100101","10011001","01000010","00111100"],
    heart: ["00000000","01100110","11111111","11111111","01111110","00111100","00011000","00000000"],
    cross: ["00011000","00011000","01111110","01111110","00011000","00011000","00011000","00011000"],
    invader: ["01000010","00100100","01111110","11011011","11111111","10111101","10100101","00100100"],
    diamond: ["00011000","00111100","01111110","11111111","11111111","01111110","00111100","00011000"],
    star: ["00011000","00011000","11111111","01111110","00111100","01111110","01100110","11000011"],
    skull: ["00111100","01111110","11011011","11011011","11111111","01111110","00100100","00111100"],
    flower: ["00111100","00111100","11011011","11111111","11011011","00111100","00011000","00011000"],
    hourglass: ["11111111","01111110","00111100","00011000","00011000","00111100","01111110","11111111"],
    shield: ["11111111","10000001","10011001","10111101","10011001","01000010","00100100","00011000"],
    robot: ["00011000","00111100","01111110","11011011","11111111","10011001","01111110","00111100"],
    stripes: ["11000011","11000011","11000011","11000011","11000011","11000011","11000011","11000011"]
};

const NAMED_COLORS = {
    white: [255,255,255], black: [0,0,0], red: [210,35,50],
    blue: [40,90,210], green: [30,145,75], yellow: [250,210,35],
    purple: [140,70,185], orange: [245,130,35], pink: [235,90,150]
};

function randomGenerator(seed) {
    const s = [0,0,0,0];
    for (let i = 0; i < seed.length; i++) {
        const j = i % 4;
        s[j] = ((s[j] << 5) - s[j]) + seed.charCodeAt(i);
    }
    return () => {
        const t = s[0] ^ (s[0] << 11);
        s[0] = s[1]; s[1] = s[2]; s[2] = s[3];
        s[3] = s[3] ^ (s[3] >> 19) ^ t ^ (t >> 8);
        return (s[3] >>> 0) / 2147483648;
    };
}

function rawHsl(next) {
    return [Math.floor(next() * 360),
        next() * 60 + 40,
        (next() + next() + next() + next()) * 25];
}

// Emulate CSS HSL hue wrapping and saturation/lightness clamping.
function hslRgb([h,s,l]) {
    h = ((h % 360) + 360) % 360;
    s = Math.max(0, Math.min(100,s)) / 100;
    l = Math.max(0, Math.min(100,l)) / 100;
    const a = s * Math.min(l, 1-l);
    const channel = n => {
        const k = (n + h/30) % 12;
        return Math.round(255 * (l - a * Math.max(-1, Math.min(k-3, 9-k, 1))));
    };
    return [channel(0),channel(8),channel(4)];
}

function blockies(seed) {
    const next = randomGenerator(seed);
    const foreground = rawHsl(next);
    const background = rawHsl(next);
    const spot = rawHsl(next);
    const hsl = [background, foreground, spot];
    const palette = hsl.map(hslRgb);
    const half = Array.from({length:32}, () => Math.min(2, Math.floor(next()*2.3)));
    return {hsl, palette, half};
}

function parseColor(value) {
    if (value === "any") return null;
    if (Object.hasOwn(NAMED_COLORS,value)) return NAMED_COLORS[value];
    if (/^#?[0-9a-f]{6}$/i.test(value)) {
        const hex = value.replace(/^#/,"");
        return [0,2,4].map(i => parseInt(hex.slice(i,i+2),16));
    }
    throw new Error("Unknown color: " + value + " (use a color name, RRGGBB, or any)");
}
const distance = (a,b) => (Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])+Math.abs(a[2]-b[2]))/3;
const halfPattern = rows => rows.flatMap(row => row.slice(0,4).split("").map(Number));

function scoreIcon(icon, target, opts) {
    const {palette,half} = icon;
    // Count each of the three actual pixel colors in both parts of the target.
    const counts = [[0,0,0],[0,0,0]];
    const totals = [0,0];
    for (let i=0;i<32;i++) { counts[target[i]][half[i]]++; totals[target[i]]++; }
    let best = null, accepted = null;
    for (const bg of opts.background ? [opts.background] : palette) {
        for (const fg of opts.foreground ? [opts.foreground] : palette) {
            if (distance(bg,fg) < opts.minContrast) continue;
            const db = palette.map(c => distance(c,bg));
            const df = palette.map(c => distance(c,fg));
            let errors=0, eb=0, ef=0;
            for (let p=0;p<3;p++) {
                // A tie is ambiguous and counts as a mismatch in either region.
                if (db[p] >= df[p]) errors += counts[0][p];
                if (df[p] >= db[p]) errors += counts[1][p];
                eb += counts[0][p]*db[p];
                ef += counts[1][p]*df[p];
            }
            const colorError = Math.max(eb/totals[0],ef/totals[1]);
            const candidate = {errors,colorError,score:errors*8+colorError,bg,fg};
            if (!best || candidate.score < best.score) best = candidate;
            if (errors <= opts.maxErrors && colorError <= opts.colorTolerance &&
                (!accepted || candidate.score < accepted.score)) accepted = candidate;
        }
    }
    return accepted ? {...accepted,match:true} : best ? {...best,match:false} : null;
}

function number(value, name, min, max) {
    if (!/^[0-9]+$/.test(String(value))) throw new Error("Invalid " + name);
    const n=Number(value);
    if (!Number.isSafeInteger(n) || n<min || n>max) throw new Error("Invalid " + name);
    return n;
}
function help() {
    console.log("Usage: node search-identicon.cjs <pattern> [threads] [options]\n" +
        "       node search-identicon.cjs --list\n" +
        "       node search-identicon.cjs --inspect <address> [--seed-case lower|checksum] [--no-color] [--index N]\n" +
        "Patterns: " + Object.keys(PATTERNS).join(", ") + "\n" +
        "Options:\n" +
        "  --background COLOR      white by default; hex, named color or any\n" +
        "  --foreground COLOR      red for heart; any for other patterns\n" +
        "  --max-errors N          allowed mismatched mirrored pixel pairs (default 2)\n" +
        "  --color-tolerance N     max mean RGB error per target region (default 40; 0..255)\n" +
        "  --min-contrast N        foreground/background target contrast (default 90; 0..255)\n" +
        "  --start N --end N       index range, end exclusive (default 0..2147483648)\n" +
        "  --seed-case MODE        lower (default) or checksum\n" +
        "  --no-color              ASCII preview instead of ANSI truecolor");
}
function parseArgs(args) {
    const positional = [], flags = {};
    for(let i=0;i<args.length;i++) {
        const arg=args[i];
        if (arg==="--no-color") { flags.noColor=true; continue; }
        if (arg.startsWith("--")) {
            if (!["--background","--foreground","--max-errors","--color-tolerance",
                  "--min-contrast","--start","--end","--seed-case"].includes(arg))
                throw new Error("Unknown option: "+arg);
            if (i+1>=args.length || args[i+1].startsWith("--"))
                throw new Error("Missing value: "+arg);
            flags[arg]=args[++i];
        } else positional.push(arg);
    }
    const pattern=positional[0];
    if (!Object.hasOwn(PATTERNS,pattern) || positional.length>2)
        throw new Error("Unknown pattern or too many arguments; use --list");
    const start=number(flags["--start"]??0,"start",0,LIMIT-1);
    const end=number(flags["--end"]??LIMIT,"end",1,LIMIT);
    if (start>=end) throw new Error("Start must be less than end");
    const seedCase=flags["--seed-case"]??"lower";
    if (!["lower","checksum"].includes(seedCase)) throw new Error("Invalid seed case");
    return {pattern,threads:number(positional[1]??Math.min(128,os.availableParallelism()),"threads",1,128),
        background:parseColor(flags["--background"]??"white"),
        foreground:parseColor(flags["--foreground"]??(pattern==="heart"?"red":"any")),
        maxErrors:number(flags["--max-errors"]??2,"max-errors",0,32),
        colorTolerance:number(flags["--color-tolerance"]??40,"color-tolerance",0,255),
        minContrast:number(flags["--min-contrast"]??90,"min-contrast",1,255),
        start,end,seedCase,noColor:!!flags.noColor};
}
function hexColor(rgb) { return "#"+rgb.map(v=>v.toString(16).padStart(2,"0")).join(""); }
function preview(icon,noColor) {
    for(let y=0;y<8;y++) {
        const row=icon.half.slice(y*4,y*4+4);
        const full=[...row,...row.slice().reverse()];
        console.log(full.map(p=>noColor?String(p)+String(p):
            "\x1b[48;2;"+icon.palette[p].join(";")+"m  \x1b[0m").join(""));
    }
    console.log("Palette (background, foreground, spot): "+icon.palette.map(hexColor).join(" "));
}
function seedAddress(address,mode) {
    const lower=address.toLowerCase();
    return mode==="checksum"?require("ethers").getAddress(lower):lower;
}
// PNG output uses only built-in Node.js modules. Each source pixel is 6x6.
function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++)
            crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
}
function encodePng(icon) {
    const {deflateSync} = require("node:zlib");
    const size = 48, scale = 6, stride = size*3+1;
    const raw = Buffer.alloc(size*stride);
    for (let y=0;y<size;y++) {
        const row = Math.floor(y/scale)*4;
        for (let x=0;x<size;x++) {
            const col = Math.floor(x/scale);
            const rgb = icon.palette[icon.half[row+Math.min(col,7-col)]];
            const offset = y*stride+1+x*3;
            raw[offset]=rgb[0];raw[offset+1]=rgb[1];raw[offset+2]=rgb[2];
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size,0);
    header.writeUInt32BE(size,4);
    header[8]=8; // Eight bits per channel.
    header[9]=2; // RGB, no alpha.
    return Buffer.concat([
        Buffer.from([137,80,78,71,13,10,26,10]),
        pngChunk("IHDR",header),
        pngChunk("IDAT",deflateSync(raw)),
        pngChunk("IEND",Buffer.alloc(0))
    ]);
}
function savePng(icon,address,index,pattern,seedCase,root) {
    const fs=require("node:fs"), path=require("node:path");
    if (!/^0x[0-9a-fA-F]{40}$/.test(address) ||
        !Number.isInteger(index) || index<0 || index>=LIMIT ||
        !(Object.hasOwn(PATTERNS,pattern)||pattern==="inspect") ||
        !["lower","checksum"].includes(seedCase))
        throw new Error("Invalid PNG export metadata");
    const directory=path.join(root??path.join(process.cwd(),"results-identicons"),pattern,seedCase);
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    // Encode hardened components with h; slash cannot be used in a filename.
    const derivation=BASE_PATH.replace(/'/g,"h").replace(/\//g,"-")+"-"+index;
    const file=path.join(directory,address+"__"+derivation+".png");
    fs.writeFileSync(file,encodePng(icon),{mode:0o600});
    return file;
}

function showResult(r,opts,label) {
    console.log("\n"+label+"\nAddress: "+r.address+"\nPath: "+BASE_PATH+"/"+r.index);
    console.log("Shape errors: "+r.errors+"/32 mirrored pairs | color error: "+r.colorError.toFixed(2)+"/255");
    const icon=blockies(seedAddress(r.address,opts.seedCase));
    preview(icon,opts.noColor || !process.stdout.isTTY);
    try {
        console.log("PNG: "+savePng(icon,r.address,r.index,opts.pattern,opts.seedCase));
    } catch (err) {
        console.error("PNG export failed: "+err.message);
    }
}
function runWorker() {
    const {publicKey,chainCode,opts,offset}=workerData;
    const ecc=require("tiny-secp256k1");
    const {BIP32Factory}=require("bip32");
    const {keccak256,getAddress}=require("ethers");
    const root=BIP32Factory(ecc).fromPublicKey(Buffer.from(publicKey,"hex"),Buffer.from(chainCode,"hex"));
    const target=halfPattern(PATTERNS[opts.pattern]);
    let best=Infinity, count=0;
    for(let i=opts.start+offset;i<opts.end;i+=opts.threads) {
        const child=root.derive(i);
        if(child.index!==i) continue;
        const key=ecc.pointCompress(child.publicKey,false);
        const address="0x"+keccak256(key.subarray(1)).slice(-40);
        count++;
        if (!address.slice(2).startsWith(RESERVED)) {
            const icon=blockies(opts.seedCase==="checksum"?getAddress(address):address);
            const result=scoreIcon(icon,target,opts);
            if(result && (result.match || result.score<best)) {
                best=Math.min(best,result.score);
                parentPort.postMessage({result:{...result,address:getAddress(address),index:i},count});
                count=0;
                if(result.match) return;
            }
        }
        if(count>=4096) {parentPort.postMessage({count});count=0;}
    }
    if(count) parentPort.postMessage({count});
}
function runSearch(opts) {
    const {openLedger,getAddress}=require("./test.cjs");
    const ecc=require("tiny-secp256k1");
    const device=openLedger();
    let parent;
    try { parent=getAddress(device,[0x8000002c,0x8000003c,0x80000000,0],false,true); }
    finally {device.close();}
    const publicKey=Buffer.from(ecc.pointCompress(parent.publicKey,true)).toString("hex");
    const chainCode=parent.chainCode.toString("hex");
    console.log("Public key retrieved. You can now disconnect your Ledger.");
    console.log("Pattern: "+opts.pattern+" | Threads: "+opts.threads+" | Seed: "+opts.seedCase);
    console.log("Index range: ["+opts.start+", "+opts.end+")");
    const workers=[];
    let best=null, tested=0, remaining=opts.threads, stopped=false;
    const start=Date.now();
    const timer=setInterval(()=>{
        const elapsed=(Date.now()-start)/1000;
        process.stdout.write("\rTested: "+tested.toLocaleString("en-US")+" | "+Math.round(tested/elapsed)+" addresses/s   ");
    },1000);
    function stop(label,code,showBest) {
        if(stopped) return;
        stopped=true;clearInterval(timer);
        for(const w of workers) w.terminate();
        console.log("\n"+label+" | Elapsed: "+((Date.now()-start)/1000).toFixed(2)+" seconds");
        if(showBest && best) showResult(best,opts,"BEST CANDIDATE (not necessarily a match)");
        process.exitCode=code;
    }
    process.once("SIGINT",()=>stop("Search interrupted",130,true));
    for(let offset=0;offset<opts.threads;offset++) {
        const worker=new Worker(__filename,{workerData:{publicKey,chainCode,opts,offset}});
        workers.push(worker);
        worker.on("message",m=>{
            if(stopped)return;
            tested+=m.count||0;
            if(!m.result)return;
            if(m.result.match) {
                showResult(m.result,opts,"MATCH FOUND");
                stop("Search complete",0,false);
                return;
            }
            if(!best || m.result.score<best.score) {
                best=m.result;
                showResult(best,opts,"NEW BEST CANDIDATE");
            }
        });
        worker.on("error",err=>stop("Worker error: "+err.message,1,true));
        worker.on("exit",code=>{
            if(stopped)return;
            if(code!==0){stop("Worker exited with status "+code,1,true);return;}
            if(--remaining===0)stop("Search range exhausted without a qualifying match",2,true);
        });
    }
}
function main(args) {
    if (!args.length || args[0]==="--help" || args[0]==="-h") {help();return;}
    if(args[0]==="--list") {
        for(const [name,rows] of Object.entries(PATTERNS)) {
            console.log(name+"\n"+rows.map(row=>row.replace(/0/g,".").replace(/1/g,"#")).join("\n")+"\n");
        }
        return;
    }
    if(args[0]==="--inspect") {
        const address=args[1];
        if(!/^0x[0-9a-fA-F]{40}$/.test(address||""))throw new Error("Expected an Ethereum address");
        let mode="lower",noColor=false,index=null;
        for(let i=2;i<args.length;i++) {
            if(args[i]==="--no-color")noColor=true;
            else if(args[i]==="--seed-case" && ["lower","checksum"].includes(args[i+1]))mode=args[++i];
            else if(args[i]==="--index" && i+1<args.length)index=number(args[++i],"index",0,LIMIT-1);
            else throw new Error("Invalid inspect option: "+args[i]);
        }
        const icon=blockies(seedAddress(address,mode));
        preview(icon,noColor||!process.stdout.isTTY);
        if(index!==null) {
            console.log("Path (supplied, not hardware-verified): "+BASE_PATH+"/"+index);
            console.log("PNG: "+savePng(icon,address,index,"inspect",mode));
        }
        return;
    }
    runSearch(parseArgs(args));
}
module.exports={PATTERNS,blockies,hslRgb,halfPattern,scoreIcon,parseArgs,parseColor,encodePng,savePng};
if(!isMainThread) runWorker();
else if(require.main===module) {
    try {main(process.argv.slice(2));}
    catch(err){console.error(err.message);process.exitCode=1;}
}
