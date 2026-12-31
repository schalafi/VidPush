import { expect,it } from "vitest";
import { region } from "./region";
it("keeps corner edits within the canvas and includes context",()=>{
  const mask = new Uint8ClampedArray(1280*720*4);
  mask[mask.length-4]=255;
  expect(region(mask,1280,720)).toEqual({x:1088,y:528,w:192,h:192,focus:true});
  mask[0]=255;
  expect(region(mask,1280,720).focus).toBe(false);
});
it("rejects an empty mask and centers a small portrait edit",()=>{
  const mask = new Uint8ClampedArray(1080*1920*4);
  expect(()=>region(mask,1080,1920)).toThrow(/visible mask/);
  mask[(960*1080+540)*4]=255;
  expect(region(mask,1080,1920)).toEqual({x:444,y:864,w:192,h:192,focus:true});
});
