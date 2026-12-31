import { test } from "node:test";
import assert from "node:assert/strict";
import { studioJob } from "../src/studioJob.js";

const fields={mode:"generate",prompt:"a cabin",width:"1920",height:"1080",seed:"123",strength:"100"};

test("native HD jobs contain no artwork or arbitrary graph",()=>{
  assert.deepEqual(studioJob({...fields,graph:"untrusted"},{}),
    {mode:"generate",prompt:"a cabin",width:1920,height:1080,seed:123,strength:100});
});
test("rejects invalid settings before reserving a GPU",()=>{
  for(const invalid of [{mode:"inpaint"},{width:"8192"},{strength:"200"},{seed:"-1"},{prompt:" "},{prompt:"a".repeat(801)}])
    assert.throws(()=>studioJob({...fields,...invalid},{}));
});
test("inpainting checks both PNG sizes",()=>{
  const png=Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a0000000d49484452","hex").copy(png);
  png.writeUInt32BE(1920,16);png.writeUInt32BE(1080,20);
  const params={...fields,mode:"inpaint"};
  assert.ok("mask" in studioJob(params,{artwork:png,mask:png}));
  const other=Buffer.from(png);other.writeUInt32BE(1280,16);
  assert.throws(()=>studioJob(params,{artwork:png,mask:other}));
});
