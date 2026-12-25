/** A file with the boxes of an MP4 that matter here, and nothing playable in it. */
export function mp4({ seconds, timescale = 1000, version = 0, moovLast = true, duration = Math.round(seconds * timescale) }) {
  const box = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + body.length, 0);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body]);
  };
  const mvhd = Buffer.alloc(version === 1 ? 112 : 100);
  mvhd[0] = version;
  if (version === 1) {
    mvhd.writeUInt32BE(timescale, 20);
    mvhd.writeBigUInt64BE(BigInt(duration), 24);
  } else {
    mvhd.writeUInt32BE(timescale, 12);
    mvhd.writeUInt32BE(duration, 16);
  }
  const moov = box("moov", Buffer.concat([box("free", Buffer.alloc(5)), box("mvhd", mvhd)]));
  const mdat = box("mdat", Buffer.alloc(4096, 1));
  return Buffer.concat([box("ftyp", Buffer.from("isom0000")), ...(moovLast ? [mdat, moov] : [moov, mdat])]);
}
