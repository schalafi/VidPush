import { describe, expect, it } from "vitest";
import { History, snap } from "./projects";
import { output, type Layer } from "./engine";
import type { Canvas } from "./vendor/fabric";

describe("studio history and snapping", () => {
  it("discards a redo branch only after a new edit", () => {
    const h = new History();
    h.push("a"); h.push("b"); h.push("b");
    expect(h.index).toBe(1);
    h.index--;
    h.push("c");
    expect(h.states).toEqual(["a", "c"]);
  });
  it("bounds the history while retaining the newest edit", () => {
    const h = new History();
    for(let i=0;i<100;i++) h.push(String(i));
    expect(h.states).toHaveLength(40);
    expect(h.states[h.index]).toBe("99");
  });
  it("matches left, center and right within tolerance", () => {
    expect(snap(-3, 80, 1280, 5)).toEqual({ guide: 0, offset: 3 });
    expect(snap(602, 80, 1280, 5)).toEqual({ guide: 640, offset: -2 });
    expect(snap(1198, 80, 1280, 5)).toEqual({ guide: 1280, offset: 2 });
    expect(snap(201, 80, 1280, 5)).toBeUndefined();
  });
});

function fixture() {
  const layers = [false,true].map(mask => ({
    mask, visible:true, opacity:.55, stroke:"#ff4081",
    set(key: string | object,value:unknown) { Object.assign(this,typeof key === "string" ? {[key]:value} : key); },
  }));
  const frames: Partial<Layer>[][] = [];
  const c = {
    backgroundColor: "#222838", getObjects: () => layers,
    discardActiveObject() {}, requestRenderAll() {},
    toCanvasElement() {
      frames.push(layers.map(({visible,opacity,stroke}) => ({visible,opacity,stroke})));
      return { toBlob(cb:(b:Blob)=>void,type:string,quality:number) {
        cb(new Blob([new Uint8Array(type === "image/jpeg" && quality > .9 ? 2200000 : 100)],{type}));
      }};
    },
  } as unknown as Canvas;
  return { c, frames, layers };
}

describe("studio export", () => {
  it("excludes masks from artwork and compresses JPEG to fit the uploader", async () => {
    const {c,frames,layers} = fixture();
    const file = await output(c,"jpeg","cover");
    expect(file.name).toBe("cover.jpg");
    expect(file.size).toBe(100);
    expect(frames[0].map(o=>o.visible)).toEqual([true,false]);
    expect(layers[1].visible).toBe(true);
  });
  it("isolates the mask and restores editing properties", async () => {
    const {c,frames,layers} = fixture();
    expect((await output(c,"mask","cover")).name).toBe("cover-mask.png");
    expect(frames[0][0].visible).toBe(false);
    expect(frames[0][1]).toEqual({visible:true,opacity:1,stroke:"#ffffff"});
    expect(layers[1].opacity).toBe(.55);
    expect(c.backgroundColor).toBe("#222838");
  });
  it("restores visibility even when rendering fails", async () => {
    const {c,layers} = fixture();
    c.toCanvasElement = () => { throw new Error("Render failed"); };
    await expect(output(c,"png","test")).rejects.toThrow("Render failed");
    expect(layers[1].visible).toBe(true);
  });
});
