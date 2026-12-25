import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mp4 } from "./video.test-helper.mjs";
import { videoDurationSec } from "./video.mjs";

let dir;
beforeAll(async () => void (dir = await mkdtemp(join(tmpdir(), "video-"))));
afterAll(() => rm(dir, { recursive: true, force: true }));

const read = async (bytes) => {
  const file = join(dir, "v.mp4");
  await writeFile(file, bytes);
  return videoDurationSec(file);
};

it("reads the length of an MP4 or MOV, wherever the index is", async () => {
  expect(await read(mp4({ seconds: 42.5 }))).toBe(42.5);
  expect(await read(mp4({ seconds: 42.5, moovLast: false }))).toBe(42.5);
  expect(await read(mp4({ seconds: 7200, version: 1, timescale: 90_000 }))).toBe(7200);
});

it("answers null, never a guess, when the file does not say", async () => {
  expect(await read(mp4({ seconds: 0 }))).toBeNull(); // a fragmented MP4 says 0
  expect(await read(mp4({ seconds: 1, duration: 0xffffffff }))).toBeNull();
  expect(await read(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8, 9]))).toBeNull(); // WebM
  expect(await read(mp4({ seconds: 5 }).subarray(0, 4130))).toBeNull(); // cut short
  expect(await read(Buffer.alloc(64))).toBeNull(); // boxes of size 0
});
