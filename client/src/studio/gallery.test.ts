import { expect, it } from "vitest";
import { applyWarning, gallery, type Generation } from "./gallery";

const first: Generation = { id:"a", created:1, format:"Full HD", prompt:"Cabin", seed:"7", thumbnail:"small", result:"original" };
const second = { ...first, id:"b", created:2, result:"second" };

it("keeps closed or applied results and reopens without duplicating or reordering", () => {
  const one = gallery({items:[]}, {type:"generated", item:first});
  expect(one.preview).toBe(first);
  const closed = gallery(one, {type:"close"});
  expect(closed.preview).toBeUndefined();
  const two = gallery(closed, {type:"generated", item:second});
  expect(two.preview).toBe(second);
  const reopened = gallery(two, {type:"open", item:first});
  expect(reopened.preview).toBe(first);
  expect(reopened.items.map(card => card.id)).toEqual(["b","a"]);
  expect(gallery(reopened,{type:"remove",item:{...first}})).toEqual({items:[two.items[0]]});
});

it("allows full images after edits and warns when dimensions change", () => {
  expect(applyWarning(first,"Full HD",()=>"changed")).toBeUndefined();
  expect(applyWarning(first,"Landscape",()=>"")).toContain("Full HD");
});

it("only applies a masked patch to its original artwork and mask", () => {
  const edit = {...first, edit:{source:"original",patch:"patch",strength:80}};
  expect(applyWarning(edit,"Full HD",()=>"changed")).toContain("mask");
  expect(applyWarning(edit,"Full HD",()=>"original")).toBeUndefined();
});

it("restores lightweight cards without retaining full images or opening a preview", () => {
  const edit = {...first, edit:{source:"canvas", patch:"pixels", strength:75}};
  const {items} = gallery({items:[]}, {type:"generated", item:edit});
  expect(items).toEqual([{id:"a", created:1, prompt:"Cabin", thumbnail:"small", masked:true}]);
  const restored = gallery({items:[]}, {type:"restore", items});
  expect(restored.preview).toBeUndefined();
  const reopened = gallery(restored, {type:"open", item:structuredClone(edit)});
  expect(reopened.preview?.edit).toEqual(edit.edit);
  expect(gallery(reopened, {type:"remove", item:structuredClone(edit)})).toEqual({items:[]});
});

it("keeps an unsaved image accessible after closing its preview", () => {
  const result = gallery({items:[]}, {type:"generated", item:first, temporary:true});
  const closed = gallery(result, {type:"close"});
  expect(closed.items[0].temporary).toBe(first);
  expect(gallery(closed, {type:"remove", item:first}).items).toEqual([]);
});
