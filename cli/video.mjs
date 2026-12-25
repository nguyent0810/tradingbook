// How long a video is, read from the file itself without a library.
import { open } from "node:fs/promises";

/**
 * Length in seconds of an MP4 or MOV, from the `mvhd` box inside `moov`.
 * Null when the file does not say: WebM, a fragmented MP4, or a damaged file.
 * Only the box headers are read, so the size of the video does not matter.
 */
export async function videoDurationSec(path) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const read = async (position, length) => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position);
      return bytesRead === length ? buffer : null;
    };
    /** Where the content of the first `type` box in [from, to) starts and ends, or null. */
    const find = async (type, from, to) => {
      let at = from;
      while (at + 8 <= to) {
        const head = await read(at, 8);
        if (!head) return null;
        let header = 8;
        let length = head.readUInt32BE(0);
        if (length === 1) {
          const large = await read(at + 8, 8);
          if (!large) return null;
          header = 16;
          length = Number(large.readBigUInt64BE(0));
        } else if (length === 0) {
          length = to - at; // The last box, up to the end.
        }
        if (length < header || at + length > to) return null;
        if (head.toString("latin1", 4, 8) === type) return { from: at + header, to: at + length };
        at += length;
      }
      return null;
    };

    const moov = await find("moov", 0, size);
    const mvhd = moov && (await find("mvhd", moov.from, moov.to));
    const body = mvhd && (await read(mvhd.from, Math.min(32, mvhd.to - mvhd.from)));
    if (!body || body.length < 32) return null;
    const long = body[0] === 1;
    const timescale = body.readUInt32BE(long ? 20 : 12);
    const duration = long ? Number(body.readBigUInt64BE(24)) : body.readUInt32BE(16);
    // All ones means "not known".
    const unknown = long ? body.readBigUInt64BE(24) === 0xffffffffffffffffn : duration === 0xffffffff;
    return timescale > 0 && duration > 0 && !unknown ? duration / timescale : null;
  } finally {
    await file.close();
  }
}
