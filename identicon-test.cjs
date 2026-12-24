"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const {PATTERNS,blockies,hslRgb,halfPattern,scoreIcon,parseArgs,parseColor}=require("./search-identicon.cjs");

test("all patterns are binary, 8x8, symmetric and nonconstant",()=>{
    for(const [name,rows] of Object.entries(PATTERNS)) {
        assert.equal(rows.length,8,name);
        for(const row of rows) {
            assert.match(row,/^[01]{8}$/);
            assert.equal(row,row.split("").reverse().join(""),name);
        }
        assert.equal(halfPattern(rows).length,32);
        assert.ok(halfPattern(rows).includes(0)&&halfPattern(rows).includes(1),name);
    }
});
test("reference Blockies fixture (verified against upstream renderer)",()=>{
    const result=blockies("0x"+"0".repeat(40));
    assert.deepEqual(result.half,[0,0,1,0,1,0,0,0,0,1,1,0,2,1,1,1,1,0,1,2,1,0,0,1,2,0,0,0,0,0,2,1]);
    assert.deepEqual(result.palette,[[44,118,209],[218,69,84],[200,123,165]]);
    assert.deepEqual(result,blockies("0x"+"0".repeat(40)));
});
test("CSS HSL conversion clamps and wraps",()=>{
    assert.deepEqual(hslRgb([0,100,50]),[255,0,0]);
    assert.deepEqual(hslRgb([480,140,50]),[0,255,0]);
    assert.deepEqual(hslRgb([123,100,140]),[255,255,255]);
});
const opts=parseArgs(["heart","8"]);
const heart=halfPattern(PATTERNS.heart);
const palette=[[255,255,255],[210,35,50],[255,255,255]];
test("perfect heart matches, including visually equivalent spot color",()=>{
    const half=heart.map(v=>v===0?2:1);
    const r=scoreIcon({palette,half},heart,{...opts,maxErrors:0,colorTolerance:0});
    assert.equal(r.match,true);
    assert.equal(r.errors,0);
    assert.equal(r.colorError,0);
});
test("a mirrored pixel-pair error fails a strict shape threshold",()=>{
    const half=heart.slice();
    half[0]=1-half[0];
    const r=scoreIcon({palette,half},heart,{...opts,maxErrors:0});
    assert.equal(r.errors,1);
    assert.equal(r.match,false);
});
test("correct shape in wrong colors does not meet the color threshold",()=>{
    const r=scoreIcon({palette:[[255,255,255],[0,0,0],[0,0,0]],half:heart},heart,{...opts,colorTolerance:0});
    assert.equal(r.match,false);
    assert.ok(r.colorError>0);
});
test("argument validation and half-open bounded ranges",()=>{
    assert.equal(opts.threads,8);
    assert.equal(opts.end,2147483648);
    assert.deepEqual(opts.background,[255,255,255]);
    assert.deepEqual(opts.foreground,[210,35,50]);
    assert.equal(parseArgs(["cross","4","--start","100","--end","200","--foreground","any"]).start,100);
    assert.deepEqual(parseColor("#123456"),[18,52,86]);
    assert.throws(()=>parseArgs(["unknown"]));
    assert.throws(()=>parseArgs(["heart","0"]));
    assert.throws(()=>parseArgs(["heart","8","--start","10","--end","10"]));
    assert.throws(()=>parseArgs(["heart","8","--end","2147483649"]));
    assert.throws(()=>parseArgs(["heart","8","--background","notacolor"]));
    assert.throws(()=>parseArgs(["heart","8","--seed-case","invalid"]));
});
