import type * as F from "./vendor/fabric";
import url from "./vendor/fabric-5.4.2.min.js?url";
import { formats, type Format } from "./projects";

let loading: Promise<typeof F> | undefined;
export function loadFabric() {
  return loading ??= new Promise<typeof F>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = () => {
      const lib = (window as unknown as { fabric: typeof F }).fabric;
      Object.assign(lib, {enableGLFiltering: false});
      resolve(lib);
    };
    script.onerror = () => { loading = undefined; reject(new Error("Could not load the canvas library.")); };
    document.head.append(script);
  });
}

export type Layer = F.Object & {
  name?: string;
  mask?: boolean;
  adjustments?: Record<string, number>;
};
export const extras = ["name", "mask", "adjustments", "selectable", "evented"];
export function snapshot(c: F.Canvas, format: Format) {
  return JSON.stringify({ format, canvas: c.toJSON(extras) });
}

// Decode into a bounded raster first. Projects never embed external URLs or SVG markup.
export async function raster(source: File | HTMLVideoElement) {
  const file = source instanceof File;
  const img = file ? await createImageBitmap(source) : source;
  try {
    const w = img instanceof HTMLVideoElement ? img.videoWidth : img.width;
    const h = img instanceof HTMLVideoElement ? img.videoHeight : img.height;
    if (!w || !h) throw new Error("Frame is not ready.");
    const scale = Math.min(1, 2560 / Math.max(w, h));
    const surface = document.createElement("canvas");
    surface.width = Math.max(1, Math.round(w * scale));
    surface.height = Math.max(1, Math.round(h * scale));
    surface.getContext("2d")!.drawImage(img, 0, 0, surface.width, surface.height);
    const jpeg = !file || source.type === "image/jpeg";
    const image = new Image();
    image.src = surface.toDataURL(jpeg ? "image/jpeg" : "image/png", .94);
    await image.decode();
    return image;
  } finally {
    if (img instanceof ImageBitmap) img.close();
  }
}

export function resize(c: F.Canvas, format: Format, scale: number) {
  const [width, height] = formats[format];
  c.setDimensions({ width, height });
  c.setDimensions({ width: width * scale + "px", height: height * scale + "px" }, { cssOnly: true });
  c.calcOffset();
}

export async function output(c: F.Canvas, kind: "png" | "jpeg" | "mask", title: string) {
  c.discardActiveObject();
  const background = c.backgroundColor;
  const layers: Layer[] = c.getObjects();
  const original = layers.map(o => ({ visible: o.visible, opacity: o.opacity, stroke: o.stroke }));
  let bitmap: HTMLCanvasElement;
  try {
    if (kind === "mask") c.backgroundColor = "#000000";
    layers.forEach(o => {
      if (kind === "mask" && o.mask) o.set({ stroke: "#ffffff", opacity: 1 });
      else if (kind === "mask" || o.mask) o.set("visible", false);
    });
    bitmap = c.toCanvasElement(1);
  } finally {
    layers.forEach((o, i) => o.set(original[i]));
    c.backgroundColor = background;
    c.requestRenderAll();
  }
  const jpeg = kind === "jpeg";
  const type = jpeg ? "image/jpeg" : "image/png";
  for (const quality of jpeg ? [.95, .88, .78, .65, .5, .35] : [1]) {
    const blob = await new Promise<Blob | null>(resolve => bitmap.toBlob(resolve, type, quality));
    if (blob && (!jpeg || blob.size <= 2 * 1024 * 1024)) {
      return new File([blob], (title.trim() || "thumbnail") + (jpeg ? ".jpg" : kind === "mask" ? "-mask.png" : ".png"), { type });
    }
  }
  throw new Error("Export failed. Try a smaller canvas.");
}
