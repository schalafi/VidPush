import type { Format } from "./projects";

export type Generation = {
  id: string;
  created: number;
  format: Format;
  prompt: string;
  seed: string;
  thumbnail: string;
  result: string;
  edit?: { source: string; patch: string; strength: number };
};

export type Summary = Pick<Generation, "id" | "created" | "prompt" | "thumbnail"> & {
  masked: boolean;
  temporary?: Generation;
};
export function summarize({ id, created, prompt, thumbnail, edit }: Generation): Summary {
  return { id, created, prompt, thumbnail, masked: !!edit };
}

export type Gallery = { items: Summary[]; preview?: Generation };
type Action = { type: "open" | "remove"; item: Generation } | { type: "close" }
  | { type: "restore"; items: Summary[] }
  | { type: "generated"; item: Generation; temporary?: boolean };

export function gallery(state: Gallery, action: Action): Gallery {
  switch (action.type) {
    case "restore": return { items: action.items };
    case "generated": {
      const card = summarize(action.item);
      if (action.temporary) card.temporary = action.item;
      return { items: [card, ...state.items], preview: action.item };
    }
    case "open": return { ...state, preview: action.item };
    case "close": return { items: state.items };
    case "remove": return { items: state.items.filter(item => item.id !== action.item.id) };
  }
}

export function applyWarning(item: Generation, format: Format, snapshot: () => string) {
  if (item.format !== format) return "Switch the canvas to " + item.format + " to apply this image.";
  if (item.edit && item.edit.source !== snapshot()) return "Restore the original artwork and mask to apply this edit.";
}
