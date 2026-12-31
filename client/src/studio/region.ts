// Focus the model on the artwork around the mask. The bridge accepts a square
// Studio canvas, so a close-up can reuse the same workflow as a square project.
export function region(alpha: Uint8ClampedArray, width: number, height: number) {
  let left=width, top=height, right=-1, bottom=-1;
  for (let i=0; i<alpha.length; i+=4) {
    if (alpha[i] <= 127) continue;
    const x=(i/4)%width, y=Math.floor(i/4/width);
    left=Math.min(left,x); right=Math.max(right,x);
    top=Math.min(top,y); bottom=Math.max(bottom,y);
  }
  if (right<0) throw Error("Paint a visible mask inside the canvas first.");
  const side=Math.max(right-left+1,bottom-top+1);
  const limit=Math.min(width,height);
  if (side>limit*.9) return {x:0,y:0,w:width,h:height,focus:false};
  const span=Math.min(limit,Math.max(192,Math.ceil(side*1.35)));
  const start=(a:number,b:number,max:number)=>Math.max(0,Math.min(max-span,Math.floor((a+b+1-span)/2)));
  return {x:start(left,right,width),y:start(top,bottom,height),w:span,h:span,focus:true};
}
