const supported = new Set(["1920x1080","1280x720","1080x1920","1080x1080"]);

export function studioJob(fields: Record<string, unknown>, files: {artwork?:Buffer; mask?:Buffer}) {
  const { prompt, mode, width, height, strength, seed } = fields;
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length>800 ||
      typeof seed !== "string" || !/^\d{1,9}$/.test(seed) ||
      typeof strength !== "string" || !/^\d{1,3}$/.test(strength) || +strength<1 || +strength>100 ||
      typeof width !== "string" || typeof height !== "string" || !supported.has(width+"x"+height) ||
      (mode!=="generate" && mode!=="inpaint")) throw Error("Invalid Studio settings.");
  const params = { prompt:prompt.trim(), mode, width:+width, height:+height, strength:+strength, seed:+seed };
  if (mode==="generate") {
    if (files.artwork || files.mask) throw Error("Unexpected reference image.");
    return params;
  }
  function png(buf?:Buffer) {
    if (!buf || buf.length<33 || buf.toString("hex",0,16)!=="89504e470d0a1a0a0000000d49484452" ||
        buf.readUInt32BE(16)!==params.width || buf.readUInt32BE(20)!==params.height)
      throw Error("Invalid artwork or mask dimensions.");
    return buf.toString("base64");
  }
  return {...params, artwork:png(files.artwork), mask:png(files.mask)};
}
