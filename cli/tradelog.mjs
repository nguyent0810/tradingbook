#!/usr/bin/env node
// tradelog — đăng video lên TikTok qua tài khoản TradeLog, từ dòng lệnh.
//
// Mọi lệnh gọi máy chủ TradeLog bằng khoá API cá nhân (tạo ở Cài đặt → Khoá API).
// Máy chủ áp dụng đúng các quy tắc của form trên web; công cụ này không gọi
// TikTok trực tiếp và không bao giờ tự chọn chế độ hiển thị thay bạn.
import { openAsBlob } from "node:fs";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { upload } from "@vercel/blob/client";
import {
  consentLine,
  creatorConflicts,
  disclosureLine,
  isUnconfirmed,
  keyWasAccepted,
  parsePost,
  postMayHaveGoneThrough,
  PRIVACY_LABEL,
  safeName,
  UsageError,
  videoType,
} from "./args.mjs";
import { videoDurationSec } from "./video.mjs";

const DEFAULT_URL = "https://tradingbook-phi.vercel.app";
const CONFIG_PATH = join(homedir(), ".tradelog", "config.json");
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const POLL_MS = 5000;
const POLL_LIMIT_MS = 10 * 60 * 1000;

const HELP = `tradelog — đăng video lên TikTok qua TradeLog

Cách dùng:
  tradelog login                      Lưu khoá API vào ${CONFIG_PATH}
  tradelog whoami                     Tài khoản TikTok đang kết nối và các lựa chọn hiện có
  tradelog post <tệp> --privacy <chế độ> [tuỳ chọn]
  tradelog status [id]                Trạng thái một bài, hoặc các bài gần đây

Tuỳ chọn của post:
  --privacy <chế độ>   BẮT BUỘC: PUBLIC_TO_EVERYONE | MUTUAL_FOLLOW_FRIENDS |
                       FOLLOWER_OF_CREATOR | SELF_ONLY
  --title "<nội dung>" Mô tả và hashtag
  --comment            Cho phép bình luận (mặc định tắt)
  --duet               Cho phép Duet (mặc định tắt)
  --stitch             Cho phép Stitch (mặc định tắt)
  --your-brand         Khai báo: quảng bá cho chính bạn
  --branded-content    Khai báo: hợp tác có trả phí với bên thứ ba
  --yes                Bỏ câu hỏi xác nhận trước khi đăng
  --no-wait            Không chờ TikTok xử lý xong

Cấu hình:
  TRADELOG_API_KEY     Khoá API (ưu tiên hơn tệp cấu hình)
  TRADELOG_URL         Địa chỉ TradeLog (mặc định ${DEFAULT_URL})

Mã thoát:
  0  Xong, hoặc TikTok đã nhận bài và đang xử lý
  1  Lỗi; bài không được đăng
  2  Sai cú pháp
  3  KHÔNG RÕ bài đã được nhận hay chưa. Xem \`tradelog status\` và kiểm tra
     trên TikTok trước khi chạy lại, để khỏi đăng hai lần
  4  TikTok ĐÃ nhận bài nhưng không hỏi được trạng thái. Đừng đăng lại; xem
     \`tradelog status <id>\`
`;

const ERRORS = {
  unauthorized: "Khoá API không hợp lệ hoặc đã bị thu hồi.",
  not_configured: "Tính năng TikTok chưa được cấu hình trên máy chủ.",
  not_connected: "Tài khoản TradeLog này chưa kết nối TikTok. Hãy kết nối trên trang Đăng video.",
  reconnect_required: "Kết nối TikTok đã hết hạn. Hãy kết nối lại trên trang Đăng video.",
  access_token_invalid: "Kết nối TikTok không còn hiệu lực. Hãy kết nối lại trên trang Đăng video.",
  unaudited_client_can_only_post_to_private_accounts:
    "Ứng dụng đang chờ TikTok xét duyệt nên chỉ đăng được lên tài khoản TikTok để chế độ riêng tư.",
  privacy_level_option_mismatch: "Chế độ hiển thị không còn khả dụng với tài khoản này.",
  url_ownership_unverified: "Máy chủ chưa xác minh tên miền với TikTok.",
  spam_risk_too_many_posts: "Tài khoản đã đạt giới hạn số bài đăng trong ngày.",
  spam_risk_user_banned_from_posting: "Tài khoản TikTok này đang bị hạn chế đăng bài.",
  reached_active_user_cap: "Ứng dụng đã đạt giới hạn người dùng trong ngày.",
  rate_limit_exceeded: "Thao tác quá nhanh. Hãy đợi một phút rồi thử lại.",
  storage_not_configured: "Kho lưu video chưa được cấu hình trên máy chủ.",
  invalid_media: "Tệp video không hợp lệ.",
  tiktok_unreachable: "Không kết nối được tới TikTok. Hãy thử lại sau.",
  video_pull_failed: "TikTok không tải được video. Hãy thử lại.",
  file_format_check_failed: "TikTok không hỗ trợ định dạng video này.",
  duration_check_failed: "Độ dài video không đạt yêu cầu của TikTok.",
  frame_rate_check_failed: "Tốc độ khung hình phải từ 23 đến 60 FPS.",
  picture_size_check_failed: "Kích thước khung hình phải từ 360 đến 4096 px.",
};

class CliError extends Error {
  /** HTTP status of the reply that caused it, when there was one. */
  status = 0;
  /** The server's own error code, when the reply was one of TradeLog's. */
  code = null;
  outcome = null;
  exitCode = 1;
}

function explain(code) {
  return ERRORS[code] ?? `Lỗi: ${code}`;
}

async function loadConfig() {
  let file = {};
  try {
    file = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
  } catch {
    // No config file yet: the environment may still supply everything.
  }
  const url = (process.env.TRADELOG_URL || file.url || DEFAULT_URL).replace(/\/+$/, "");
  const key = process.env.TRADELOG_API_KEY || file.key || "";
  return { url, key };
}

/** The key is a bearer secret: it only ever travels over https (or to this machine). */
function requireSafeUrl(url) {
  if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) {
    throw new CliError("TRADELOG_URL phải là địa chỉ https (hoặc http://localhost khi phát triển).");
  }
}

async function requireConfig() {
  const config = await loadConfig();
  if (!config.key) {
    throw new CliError("Chưa có khoá API. Chạy `tradelog login` hoặc đặt biến TRADELOG_API_KEY.");
  }
  requireSafeUrl(config.url);
  return config;
}

async function api(config, path, init = {}) {
  let res;
  try {
    res = await fetch(config.url + path, {
      ...init,
      headers: { authorization: `Bearer ${config.key}`, ...(init.headers ?? {}) },
    });
  } catch {
    throw new CliError(`Không kết nối được tới ${config.url}.`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // TradeLog's codes are strings; a gateway may send JSON of its own.
    const code = typeof body?.error === "string" ? body.error : null;
    const lines = [explain(code ?? `http_${res.status}`)];
    if (Array.isArray(body?.messages)) lines.push(...body.messages.map((m) => `  - ${m}`));
    const error = new CliError(lines.join("\n"));
    error.status = res.status;
    error.code = code;
    error.outcome = body?.outcome ?? null;
    error.postId = body?.id ?? null;
    throw error;
  }
  return body;
}

async function ask(question, { secret = false } = {}) {
  // For a secret, the prompt is printed directly and readline writes nowhere,
  // so what is typed or pasted is not echoed to the terminal.
  const output = secret ? new Writable({ write: (_chunk, _enc, done) => done() }) : process.stdout;
  if (secret) process.stdout.write(question);
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return (await rl.question(secret ? "" : question)).trim();
  } finally {
    rl.close();
    if (secret) process.stdout.write("\n");
  }
}

async function cmdLogin() {
  if (!process.stdin.isTTY) throw new CliError("`tradelog login` cần chạy trong cửa sổ dòng lệnh tương tác.");
  const current = await loadConfig();
  requireSafeUrl(current.url);
  const key = await ask("Dán khoá API (tạo ở Cài đặt → Khoá API; sẽ không hiện khi dán): ", { secret: true });
  if (!key.startsWith("tlk_")) throw new CliError("Khoá API phải bắt đầu bằng tlk_.");
  const config = { url: current.url, key };
  let creator = null;
  let problem = null;
  try {
    ({ creator } = await api(config, "/api/tiktok/creator-info"));
  } catch (err) {
    // The key is good and TikTok is not ready yet: that is no reason to forget the key.
    if (!(err instanceof CliError) || !keyWasAccepted(err)) throw err;
    problem = err.message;
  }
  await mkdir(dirname(CONFIG_PATH), { recursive: true });
  await writeFile(CONFIG_PATH, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  // `mode` only applies to a new file; tighten one that already existed.
  await chmod(CONFIG_PATH, 0o600).catch(() => undefined);
  if (creator) {
    console.log(`Đã lưu khoá vào ${CONFIG_PATH}. Tài khoản TikTok: ${creator.nickname} (@${creator.username}).`);
  } else {
    console.log(`Đã lưu khoá vào ${CONFIG_PATH}. Khoá hợp lệ, nhưng chưa dùng được TikTok: ${problem}`);
  }
}

function printCreator(creator) {
  console.log(`Tài khoản TikTok: ${creator.nickname} (@${creator.username})`);
  console.log(`Chế độ hiển thị:  ${creator.privacyLevelOptions.join(", ")}`);
  const off = [
    creator.commentDisabled && "bình luận",
    creator.duetDisabled && "duet",
    creator.stitchDisabled && "stitch",
  ].filter(Boolean);
  console.log(`Đang tắt ở TikTok: ${off.length ? off.join(", ") : "không có"}`);
  console.log(`Video dài tối đa: ${creator.maxVideoPostDurationSec} giây`);
}

async function cmdWhoami() {
  const config = await requireConfig();
  const { creator } = await api(config, "/api/tiktok/creator-info");
  console.log(`TradeLog:         ${config.url}`);
  printCreator(creator);
}

function statusText(post) {
  if (isUnconfirmed(post)) {
    return "Chưa xác nhận được — bài có thể đã lên TikTok, hãy kiểm tra trên TikTok trước khi đăng lại";
  }
  if (post.status === "PUBLISH_COMPLETE") return "Đã đăng";
  if (post.status === "FAILED") return `Thất bại${post.failReason ? ` — ${explain(post.failReason)}` : ""}`;
  return "TikTok đang xử lý";
}

function statusExit(post) {
  if (isUnconfirmed(post)) return 3;
  return post.status === "FAILED" ? 1 : 0;
}

function printPost(post) {
  const title = post.title ? ` "${post.title}"` : "";
  console.log(`${post.id}  ${statusText(post)}  [${post.privacyLevel}]${title}  ${post.createdAt}`);
}

async function cmdStatus(argv) {
  const config = await requireConfig();
  if (argv.length > 1) throw new UsageError("Cách dùng: tradelog status [id]");
  if (argv.length === 1) {
    const { post } = await api(config, `/api/tiktok/status?id=${encodeURIComponent(argv[0])}`);
    printPost(post);
    return statusExit(post);
  }
  const { posts } = await api(config, "/api/tiktok/status");
  if (posts.length === 0) console.log("Chưa có bài đăng nào.");
  for (const post of posts) printPost(post);
  return 0;
}

/** TikTok has the post; only the question how it went got no answer. Not a failed post. */
function cannotFollow(id, reason) {
  const error = new CliError(
    [
      reason,
      "Bài ĐÃ được TikTok nhận, chỉ không hỏi được trạng thái. Đừng đăng lại.",
      `Xem lại sau: tradelog status ${id}`,
    ].join("\n")
  );
  error.exitCode = 4;
  return error;
}

async function waitForPost(config, id) {
  const deadline = Date.now() + POLL_LIMIT_MS;
  let lastError = null;
  process.stdout.write("TikTok đang xử lý");
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    let post;
    try {
      ({ post } = await api(config, `/api/tiktok/status?id=${encodeURIComponent(id)}`));
      if (!post) throw new CliError("Máy chủ trả lời không đọc được.");
      lastError = null;
    } catch (err) {
      // The server answered and refused (revoked key, unknown post): waiting will not help.
      if (err instanceof CliError && err.status >= 400 && err.status < 500) {
        process.stdout.write("\n");
        throw cannotFollow(id, err.message);
      }
      lastError = err;
      process.stdout.write("?");
      continue; // A dropped request or server hiccup: the next poll tries again.
    }
    if (post.status === "PUBLISH_COMPLETE" || post.status === "FAILED") {
      process.stdout.write("\n");
      return post;
    }
    process.stdout.write(".");
  }
  process.stdout.write("\n");
  if (lastError) {
    throw cannotFollow(id, lastError instanceof CliError ? lastError.message : "Máy chủ trả lời không đọc được.");
  }
  return null;
}

/** Sends the post; an unclear answer is told as unclear, never as a failure. */
async function sendPost(config, body) {
  let reply = null;
  let problem = "Máy chủ trả lời không đọc được.";
  let postId = null;
  try {
    reply = await api(config, "/api/tiktok/post", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (!(err instanceof CliError) || !postMayHaveGoneThrough(err)) throw err;
    problem = err.message;
    postId = err.postId ?? null;
  }
  if (reply?.id) return reply.id;
  const unclear = new CliError(
    [
      problem,
      "KHÔNG RÕ kết quả: bài CÓ THỂ đã được TikTok nhận.",
      `Trước khi chạy lại, xem \`tradelog status${postId ? ` ${postId}` : ""}\` và kiểm tra trên TikTok, để khỏi đăng hai lần.`,
    ].join("\n")
  );
  unclear.exitCode = 3;
  throw unclear;
}

async function cmdPost(argv) {
  const { file, draft, yes, wait } = parsePost(argv);
  const contentType = videoType(file);
  if (!contentType) throw new UsageError("Chỉ nhận tệp .mp4, .mov hoặc .webm.");
  const info = await stat(file).catch(() => null);
  if (!info || !info.isFile()) throw new CliError(`Không tìm thấy tệp: ${file}`);
  if (info.size === 0) throw new CliError("Tệp video rỗng.");
  if (info.size > MAX_VIDEO_BYTES) throw new CliError("Tệp video lớn hơn 500 MB.");

  const config = await requireConfig();
  // Fresh creator info every time, as TikTok requires before a post is made.
  const { creator, uploadPrefix } = await api(config, "/api/tiktok/creator-info");
  const durationSec = await videoDurationSec(file);
  const conflicts = creatorConflicts(draft, creator, durationSec);
  if (conflicts.length > 0) throw new CliError(conflicts.join("\n"));

  console.log(`Đăng lên:      ${creator.nickname} (@${creator.username})`);
  console.log(`Tệp:           ${file} (${(info.size / 1024 / 1024).toFixed(1)} MB)`);
  console.log(`Độ dài:        ${durationSec == null ? "không đọc được, TikTok sẽ kiểm tra" : `${Math.ceil(durationSec)} giây`}`);
  console.log(`Tiêu đề:       ${draft.title || "(trống)"}`);
  console.log(`Ai được xem:   ${PRIVACY_LABEL[draft.privacyLevel]} (${draft.privacyLevel})`);
  const allowed = [draft.allowComment && "bình luận", draft.allowDuet && "duet", draft.allowStitch && "stitch"].filter(Boolean);
  console.log(`Cho phép:      ${allowed.length ? allowed.join(", ") : "không có"}`);
  const disclosure = disclosureLine(draft);
  if (disclosure) console.log(disclosure);
  console.log(consentLine(draft));

  if (!yes) {
    if (!process.stdin.isTTY) {
      throw new CliError("Cần xác nhận trước khi đăng. Chạy trong cửa sổ tương tác, hoặc thêm --yes.");
    }
    const answer = (await ask("Đăng video này? (y/N) ")).toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      console.log("Đã huỷ. Chưa có gì được gửi đi.");
      return 0;
    }
  }

  let lastPct = -1;
  const blob = await upload(uploadPrefix + safeName(basename(file)), await openAsBlob(file, { type: contentType }), {
    access: "public",
    handleUploadUrl: `${config.url}/api/tiktok/upload`,
    headers: { authorization: `Bearer ${config.key}` },
    contentType,
    multipart: info.size > 20 * 1024 * 1024,
    onUploadProgress: ({ percentage }) => {
      const pct = Math.floor(percentage);
      if (pct !== lastPct && pct % 10 === 0) {
        lastPct = pct;
        process.stdout.write(`\rĐang tải video lên… ${pct}%`);
      }
    },
  }).catch((err) => {
    throw new CliError(`Tải video lên thất bại: ${err instanceof Error ? err.message : String(err)}`);
  });
  process.stdout.write("\rĐang tải video lên… xong \n");

  const id = await sendPost(config, { ...draft, blobUrl: blob.url, consent: true });
  console.log(`TikTok đã nhận bài. Mã bài đăng: ${id}`);
  if (!wait) {
    console.log(`Xem trạng thái: tradelog status ${id}`);
    return 0;
  }

  const post = await waitForPost(config, id);
  if (!post) {
    console.log(`TikTok vẫn đang xử lý. Xem lại sau: tradelog status ${id}`);
    return 0;
  }
  console.log(statusText(post));
  return statusExit(post);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case "login":
      await cmdLogin();
      return 0;
    case "whoami":
      await cmdWhoami();
      return 0;
    case "post":
      return cmdPost(rest);
    case "status":
      return cmdStatus(rest);
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return 0;
    default:
      throw new UsageError(`Không có lệnh "${command}". Chạy \`tradelog help\`.`);
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    if (err instanceof UsageError || err instanceof CliError) {
      console.error(err.message);
      process.exitCode = err instanceof UsageError ? 2 : err.exitCode;
    } else {
      console.error(err);
      process.exitCode = 1;
    }
  }
);
