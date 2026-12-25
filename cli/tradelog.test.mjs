/** The command itself, run against a stand-in for TradeLog and for the file store. */
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mp4 } from "./video.test-helper.mjs";

let dir;
let server;
let requests;
/** What the server does with POST /api/tiktok/post, and with GET /api/tiktok/status. */
let onPost;
let onStatus;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tradelog-"));
  requests = [];
  server = createServer((req, res) => {
    req.resume();
    const path = req.url.split("?")[0];
    requests.push(`${req.method} ${path}`);
    const json = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    req.on("end", () => {
      if (path === "/api/tiktok/creator-info") {
        return json(200, {
          creator: {
            nickname: "Me", username: "me", privacyLevelOptions: ["SELF_ONLY"], commentDisabled: false,
            duetDisabled: false, stitchDisabled: false, maxVideoPostDurationSec: 60,
          },
          uploadPrefix: "tiktok/u1/",
        });
      }
      if (path === "/api/tiktok/upload") {
        return json(200, { type: "blob.generate-client-token", clientToken: "vercel_blob_client_abc123_c2lnLnBheWxvYWQ=" });
      }
      if (path === "/api/tiktok/post") return onPost(json, res);
      if (path === "/api/tiktok/status") return onStatus(json, res);
      const pathname = "tiktok/u1/clip.mp4";
      return json(200, { url: `https://abc123.public.blob.vercel-storage.com/${pathname}`, downloadUrl: "", pathname, contentType: "video/mp4", contentDisposition: "", etag: "e" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
});

async function tradelog(args) {
  const base = `http://127.0.0.1:${server.address().port}`;
  const child = spawn(process.execPath, ["cli/tradelog.mjs", ...args], {
    env: { ...process.env, HOME: dir, USERPROFILE: dir, TRADELOG_API_KEY: "tlk_test", TRADELOG_URL: base, VERCEL_BLOB_API_URL: base, VERCEL_BLOB_RETRIES: "0" },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const code = await new Promise((r) => child.on("close", r));
  return { code, out };
}

async function run(seconds = 30, wait = ["--no-wait"]) {
  const file = join(dir, "clip.mp4");
  await writeFile(file, mp4({ seconds }));
  return tradelog(["post", file, "--privacy", "SELF_ONLY", "--yes", ...wait]);
}

const POST = { id: "post-1", title: "", privacyLevel: "SELF_ONLY", status: "PROCESSING_DOWNLOAD", failReason: null, createdAt: "2026-12-25T03:00:00.000Z" };

describe("tradelog post", { timeout: 60_000 }, () => {
  it("says the video was taken when it was", async () => {
    onPost = (json) => json(200, { id: "post-1" });
    const { code, out } = await run();
    expect(out).toContain("Mã bài đăng: post-1");
    expect(code).toBe(0);
  });

  it("an answer that never came is not a failure: it says to look before running again", async () => {
    const lost = {
      "connection cut": (_json, res) => res.destroy(),
      "gateway page": (_json, res) => {
        res.writeHead(504, { "content-type": "text/html" });
        res.end("<html>timeout</html>");
      },
      "TikTok did not answer the server": (json) => json(502, { error: "tiktok_unreachable", outcome: "unknown", id: "post-1" }),
      "a gateway's own JSON": (json) => json(504, { error: { code: "504", message: "timeout" } }),
      "an answer that cannot be read": (_json, res) => res.end("{"),
    };
    for (const [name, answer] of Object.entries(lost)) {
      onPost = answer;
      const { code, out } = await run();
      expect(out, name).toMatch(/CÓ THỂ/);
      expect(out, name).toContain("tradelog status");
      expect(out, name).not.toContain("[object");
      expect(code, name).toBe(3);
    }
  });

  it("a refusal is told as one", async () => {
    onPost = (json) => json(502, { error: "spam_risk_too_many_posts", outcome: "not_posted" });
    const { code, out } = await run();
    expect(out).toContain("giới hạn số bài đăng");
    expect(out).not.toMatch(/CÓ THỂ/);
    expect(code).toBe(1);
  });

  it("a video longer than the account allows is not uploaded", async () => {
    const { code, out } = await run(61);
    expect(out).toContain("61 giây");
    expect(code).toBe(1);
    expect(requests).toEqual(["GET /api/tiktok/creator-info"]);
  });
});

describe("tradelog after TikTok took the post", { timeout: 60_000 }, () => {
  it("not being able to follow it is not a failed post", async () => {
    onPost = (json) => json(200, { id: "post-1" });
    onStatus = (json) => json(401, { error: "unauthorized" });
    const { code, out } = await run(30, []);
    expect(out).toMatch(/ĐÃ được TikTok nhận/);
    expect(out).toContain("tradelog status post-1");
    expect(code).toBe(4);
  });

  it("status: a post nobody could confirm is neither failed nor in progress", async () => {
    for (const post of [{ ...POST, status: "INITIALIZING" }, { ...POST, status: "FAILED", failReason: "unconfirmed" }]) {
      onStatus = (json) => json(200, { post });
      const { code, out } = await tradelog(["status", "post-1"]);
      expect(out).toMatch(/Chưa xác nhận được/);
      expect(out).not.toMatch(/Thất bại|đang xử lý/);
      expect(code).toBe(3);
    }
    onStatus = (json) => json(200, { post: { ...POST, status: "FAILED", failReason: "video_pull_failed" } });
    expect(await tradelog(["status", "post-1"])).toMatchObject({ code: 1, out: expect.stringContaining("Thất bại") });
  });
});
