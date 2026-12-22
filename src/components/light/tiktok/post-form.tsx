"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { upload } from "@vercel/blob/client";
import type { CreatorInfo, PrivacyLevel } from "@/lib/tiktok/api";
import {
  ACCEPTED_VIDEO_TYPES,
  EMPTY_DRAFT,
  TITLE_MAX_UTF16,
  consentPolicies,
  disclosureLabel,
  isPrivacyOptionDisabled,
  validateDraft,
  validateVideo,
  type PostDraft,
} from "@/lib/tiktok/post-rules";
import { PRIVACY_LABEL, apiErrorLabel, failReasonLabel, statusLabel } from "./labels";

/**
 * Màn "Đăng lên TikTok", theo Content Sharing Guidelines của TikTok:
 * - thông tin tài khoản lấy mới mỗi lần mở màn;
 * - chế độ hiển thị và tương tác KHÔNG có giá trị mặc định;
 * - công bố nội dung thương mại tắt sẵn, bật lên phải chọn ít nhất một mục;
 * - video chỉ rời máy người dùng sau khi họ bấm Đăng.
 * Các câu tiếng Anh là nguyên văn TikTok yêu cầu — không dịch, không sửa.
 */

const MUSIC_URL = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
const BRANDED_URL = "https://www.tiktok.com/legal/page/global/bc-policy/en";
const POLL_MS = 5000;

type Creator =
  | { state: "loading" }
  | { state: "error"; code: string }
  | { state: "ready"; info: CreatorInfo };

type Selected = { file: File; previewUrl: string; durationSec: number | null };

type Phase =
  | { kind: "idle" }
  | { kind: "uploading"; percent: number }
  | { kind: "starting" }
  | { kind: "tracking"; postId: string; status: string; failReason: string | null }
  | { kind: "error"; message: string };

function safeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || "video";
}

export function TikTokPostForm({ userId }: { userId: string }) {
  const [creator, setCreator] = useState<Creator>({ state: "loading" });
  const [draft, setDraft] = useState<PostDraft>(EMPTY_DRAFT);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const fileInput = useRef<HTMLInputElement>(null);

  const fetchCreator = useCallback(async (): Promise<Creator> => {
    try {
      const res = await fetch("/api/tiktok/creator-info", { cache: "no-store" });
      const json = (await res.json()) as { creator?: CreatorInfo; error?: string };
      if (!res.ok || !json.creator) return { state: "error", code: json.error ?? "tiktok_unreachable" };
      return { state: "ready", info: json.creator };
    } catch {
      return { state: "error", code: "tiktok_unreachable" };
    }
  }, []);

  /** Lấy lại thông tin tài khoản theo yêu cầu của người dùng (Thử lại / Đăng video khác). */
  const loadCreator = useCallback(async () => {
    setCreator({ state: "loading" });
    setCreator(await fetchCreator());
  }, [fetchCreator]);

  // Lần mở màn: trạng thái ban đầu đã là "loading".
  useEffect(() => {
    let live = true;
    void fetchCreator().then((next) => {
      if (live) setCreator(next);
    });
    return () => {
      live = false;
    };
  }, [fetchCreator]);

  // Giải phóng URL xem trước khi đổi tệp hoặc rời trang.
  // Phụ thuộc vào chính URL: cập nhật độ dài video không được thu hồi URL đang phát.
  const previewUrl = selected?.previewUrl ?? null;
  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  // Theo dõi trạng thái bài đăng cho tới khi TikTok xử lý xong.
  const trackingId = phase.kind === "tracking" ? phase.postId : null;
  const trackingDone =
    phase.kind === "tracking" && (phase.status === "PUBLISH_COMPLETE" || phase.status === "FAILED");
  useEffect(() => {
    if (!trackingId || trackingDone) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/tiktok/status?id=${encodeURIComponent(trackingId)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = (await res.json()) as { post?: { status: string; failReason: string | null } };
        if (json.post) {
          setPhase({
            kind: "tracking",
            postId: trackingId,
            status: json.post.status,
            failReason: json.post.failReason,
          });
        }
      } catch {
        // Mất mạng tạm thời: lần hỏi kế tiếp sẽ thử lại.
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [trackingId, trackingDone]);

  const info = creator.state === "ready" ? creator.info : null;

  const videoErrors = useMemo(() => {
    if (!selected || !info) return [];
    return validateVideo(
      { durationSec: selected.durationSec, sizeBytes: selected.file.size, type: selected.file.type },
      info
    );
  }, [selected, info]);

  // Bấm "Đăng" chính là hành động đồng ý, nên kiểm tra với consent = true.
  const draftErrors = useMemo(
    () => (info ? validateDraft({ ...draft, consent: true }, info) : []),
    [draft, info]
  );

  const busy = phase.kind === "uploading" || phase.kind === "starting";
  const blockers = [...(selected ? [] : ["Hãy chọn một video."]), ...videoErrors, ...draftErrors];
  const canPublish = Boolean(info) && !busy && blockers.length === 0 && phase.kind !== "tracking";

  function set<K extends keyof PostDraft>(key: K, value: PostDraft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelected({ file, previewUrl: URL.createObjectURL(file), durationSec: null });
    setPhase({ kind: "idle" });
  }

  function reset() {
    setSelected(null);
    setDraft(EMPTY_DRAFT);
    setPhase({ kind: "idle" });
    if (fileInput.current) fileInput.current.value = "";
    void loadCreator();
  }

  async function publish() {
    if (!selected || !info || !canPublish || draft.privacyLevel === "") return;
    try {
      setPhase({ kind: "uploading", percent: 0 });
      const blob = await upload(`tiktok/${userId}/${safeName(selected.file.name)}`, selected.file, {
        access: "public",
        handleUploadUrl: "/api/tiktok/upload",
        contentType: selected.file.type,
        multipart: selected.file.size > 20 * 1024 * 1024,
        onUploadProgress: ({ percentage }) =>
          setPhase({ kind: "uploading", percent: Math.round(percentage) }),
      });

      setPhase({ kind: "starting" });
      const res = await fetch("/api/tiktok/post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          blobUrl: blob.url,
          title: draft.title,
          privacyLevel: draft.privacyLevel,
          allowComment: draft.allowComment,
          allowDuet: draft.allowDuet,
          allowStitch: draft.allowStitch,
          disclose: draft.disclose,
          yourBrand: draft.yourBrand,
          brandedContent: draft.brandedContent,
          consent: true,
        }),
      });
      const json = (await res.json()) as { id?: string; error?: string; messages?: string[] };
      if (!res.ok || !json.id) {
        setPhase({
          kind: "error",
          message: json.messages?.join(" ") || apiErrorLabel(json.error),
        });
        return;
      }
      setPhase({ kind: "tracking", postId: json.id, status: "PROCESSING_DOWNLOAD", failReason: null });
    } catch {
      setPhase({ kind: "error", message: "Không tải được video lên. Hãy kiểm tra mạng rồi thử lại." });
    }
  }

  if (creator.state === "loading") {
    return (
      <section className="lt-card" aria-busy="true">
        <p className="lt-note">Đang lấy thông tin tài khoản TikTok…</p>
      </section>
    );
  }

  if (creator.state === "error") {
    return (
      <section className="lt-card">
        <div className="lt-banner lt-banner--error" role="alert">
          <strong>Hiện chưa thể đăng</strong>
          {apiErrorLabel(creator.code)}
        </div>
        <div className="lt-actions" style={{ marginTop: 12 }}>
          <button type="button" className="lt-btn" onClick={() => void loadCreator()}>
            Thử lại
          </button>
        </div>
      </section>
    );
  }

  const c = creator.info;
  const label = disclosureLabel(draft);
  const policies = consentPolicies(draft);
  const locked = busy || phase.kind === "tracking";

  return (
    <form
      className="lt-tk-form"
      onSubmit={(e) => {
        e.preventDefault();
        void publish();
      }}
      data-testid="tiktok-post-form"
    >
      <div className="lt-tk-stack">
      <section className="lt-card" aria-labelledby="lt-tk-account">
        <h2 id="lt-tk-account" className="lt-card__title">
          Đăng lên tài khoản
        </h2>
        <div className="lt-tk-creator">
          {c.avatarUrl ? (
            // Ảnh đại diện do TikTok cấp, hết hạn sau 2 giờ nên không tối ưu hoá/lưu đệm.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.avatarUrl} alt="" referrerPolicy="no-referrer" />
          ) : null}
          <div>
            <div className="lt-tk-creator__name" data-testid="tiktok-creator-nickname">
              {c.nickname || c.username}
            </div>
            {c.username ? <div className="lt-note">@{c.username}</div> : null}
          </div>
        </div>
      </section>

      <section className="lt-card" aria-labelledby="lt-tk-video">
        <h2 id="lt-tk-video" className="lt-card__title">
          Video
        </h2>
        <div className="lt-tk-stack">
          <div className="lt-tk-drop">
            <label htmlFor="lt-tk-file" className="lt-st-label">
              Chọn video từ thiết bị
            </label>
            <input
              id="lt-tk-file"
              ref={fileInput}
              type="file"
              accept={ACCEPTED_VIDEO_TYPES.join(",")}
              onChange={onPickFile}
              disabled={locked}
            />
            <p className="lt-note">
              MP4, MOV hoặc WebM. Tài khoản này đăng được video dài tối đa{" "}
              {c.maxVideoPostDurationSec} giây.
            </p>
          </div>

          {selected ? (
            <video
              className="lt-tk-video"
              src={selected.previewUrl}
              controls
              playsInline
              preload="metadata"
              aria-label="Xem trước video sẽ đăng"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                setSelected((s) => (s ? { ...s, durationSec: Number.isFinite(d) ? d : null } : s));
              }}
            />
          ) : null}

          {videoErrors.length > 0 ? (
            <div className="lt-banner lt-banner--error" role="alert">
              {videoErrors.map((m) => (
                <div key={m}>{m}</div>
              ))}
            </div>
          ) : null}
        </div>
      </section>
      </div>

      <div className="lt-tk-stack">
      <section className="lt-card" aria-labelledby="lt-tk-details">
        <h2 id="lt-tk-details" className="lt-card__title">
          Chi tiết bài đăng
        </h2>
        <div className="lt-st-form">
          <div className="lt-st-stack">
            <label htmlFor="lt-tk-title" className="lt-st-label">
              Tiêu đề
            </label>
            <textarea
              id="lt-tk-title"
              className="lt-st-text lt-tk-area"
              value={draft.title}
              maxLength={TITLE_MAX_UTF16}
              onChange={(e) => set("title", e.target.value)}
              disabled={locked}
              placeholder="Viết mô tả và hashtag cho video"
            />
            <span className="lt-tk-count">
              {draft.title.length}/{TITLE_MAX_UTF16}
            </span>
          </div>

          <div className="lt-st-stack">
            <label htmlFor="lt-tk-privacy" className="lt-st-label">
              Ai được xem video này
            </label>
            <select
              id="lt-tk-privacy"
              className="lt-st-text lt-tk-select"
              value={draft.privacyLevel}
              onChange={(e) => set("privacyLevel", e.target.value as PrivacyLevel | "")}
              disabled={locked}
              required
            >
              <option value="" disabled>
                Chọn chế độ hiển thị
              </option>
              {c.privacyLevelOptions.map((opt) => {
                const off = isPrivacyOptionDisabled(opt, draft);
                return (
                  <option
                    key={opt}
                    value={opt}
                    disabled={off}
                    title={off ? "Branded content visibility cannot be set to private." : undefined}
                  >
                    {PRIVACY_LABEL[opt]}
                  </option>
                );
              })}
            </select>
            {draft.disclose && draft.brandedContent ? (
              <p className="lt-note">Branded content visibility cannot be set to private.</p>
            ) : null}
          </div>

          <fieldset className="lt-tk-fieldset">
            <legend>Cho phép người xem</legend>
            <div className="lt-tk-inline">
            <InteractionCheck
              label="Bình luận"
              checked={draft.allowComment}
              off={c.commentDisabled}
              locked={locked}
              onChange={(v) => set("allowComment", v)}
            />
            <InteractionCheck
              label="Duet"
              checked={draft.allowDuet}
              off={c.duetDisabled}
              locked={locked}
              onChange={(v) => set("allowDuet", v)}
            />
            <InteractionCheck
              label="Stitch"
              checked={draft.allowStitch}
              off={c.stitchDisabled}
              locked={locked}
              onChange={(v) => set("allowStitch", v)}
            />
            </div>
          </fieldset>

          <fieldset className="lt-tk-fieldset">
            <legend>Công bố nội dung thương mại</legend>
            <label className="lt-tk-check">
              <input
                type="checkbox"
                role="switch"
                checked={draft.disclose}
                disabled={locked}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    disclose: e.target.checked,
                    yourBrand: e.target.checked ? d.yourBrand : false,
                    brandedContent: e.target.checked ? d.brandedContent : false,
                  }))
                }
              />
              <span>
                Video này quảng bá cho bản thân bạn, một thương hiệu, sản phẩm hoặc dịch vụ
              </span>
            </label>

            {draft.disclose ? (
              <div className="lt-tk-sub">
                <label className="lt-tk-check">
                  <input
                    type="checkbox"
                    checked={draft.yourBrand}
                    disabled={locked}
                    onChange={(e) => set("yourBrand", e.target.checked)}
                  />
                  <span>
                    <strong>Your brand</strong>
                    <br />
                    <span className="lt-note">Bạn quảng bá cho chính mình hoặc doanh nghiệp của mình.</span>
                  </span>
                </label>
                <label
                  className={`lt-tk-check${draft.privacyLevel === "SELF_ONLY" ? " lt-tk-check--off" : ""}`}
                  title={
                    draft.privacyLevel === "SELF_ONLY"
                      ? "Branded content visibility cannot be set to private."
                      : undefined
                  }
                >
                  <input
                    type="checkbox"
                    checked={draft.brandedContent}
                    disabled={locked || draft.privacyLevel === "SELF_ONLY"}
                    onChange={(e) => set("brandedContent", e.target.checked)}
                  />
                  <span>
                    <strong>Branded content</strong>
                    <br />
                    <span className="lt-note">
                      Bạn quảng bá cho thương hiệu khác hoặc bên thứ ba (hợp tác có trả phí).
                    </span>
                  </span>
                </label>
                {draft.privacyLevel === "SELF_ONLY" ? (
                  <p className="lt-note">Branded content visibility cannot be set to private.</p>
                ) : null}
                {label ? (
                  <div className="lt-tk-info" role="status">
                    {label}
                  </div>
                ) : (
                  <p className="lt-note">
                    You need to indicate if your content promotes yourself, a third party, or both.
                  </p>
                )}
              </div>
            ) : null}
          </fieldset>
        </div>
      </section>

      <section className="lt-card" aria-labelledby="lt-tk-publish">
        <h2 id="lt-tk-publish" className="lt-card__title">
          Đăng
        </h2>
        <div className="lt-tk-stack">
          <p className="lt-tk-consent" data-testid="tiktok-consent">
            By posting, you agree to TikTok&apos;s{" "}
            {policies.includes("branded") ? (
              <>
                <a href={BRANDED_URL} target="_blank" rel="noreferrer">
                  Branded Content Policy
                </a>{" "}
                and{" "}
              </>
            ) : null}
            <a href={MUSIC_URL} target="_blank" rel="noreferrer">
              Music Usage Confirmation
            </a>
            .
          </p>

          <PhaseView phase={phase} />

          <div className="lt-actions">
            {phase.kind === "tracking" ? (
              <button type="button" className="lt-btn lt-btn--primary" onClick={reset}>
                Đăng video khác
              </button>
            ) : (
              <button
                type="submit"
                className="lt-btn lt-btn--primary"
                disabled={!canPublish}
                title={!canPublish && !busy ? blockers[0] : undefined}
                data-testid="tiktok-publish"
              >
                {busy ? "Đang gửi…" : "Đăng lên TikTok"}
              </button>
            )}
          </div>

          {!busy && phase.kind !== "tracking" && blockers.length > 0 ? (
            <p className="lt-note" data-testid="tiktok-blocker">
              {blockers[0]}
            </p>
          ) : null}
          <p className="lt-note">
            Video chỉ được gửi đi sau khi bạn bấm Đăng. Sau khi đăng, TikTok có thể cần vài phút để xử
            lý trước khi video hiện trên hồ sơ của bạn.
          </p>
        </div>
      </section>
      </div>
    </form>
  );
}

function InteractionCheck({
  label,
  checked,
  off,
  locked,
  onChange,
}: {
  label: string;
  checked: boolean;
  /** Tính năng đã bị tắt trong cài đặt TikTok của người dùng. */
  off: boolean;
  locked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className={`lt-tk-check${off ? " lt-tk-check--off" : ""}`}>
      <input
        type="checkbox"
        checked={checked && !off}
        disabled={off || locked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {label}
        {off ? " (đã tắt trong cài đặt TikTok của bạn)" : ""}
      </span>
    </label>
  );
}

function PhaseView({ phase }: { phase: Phase }) {
  if (phase.kind === "uploading") {
    return (
      <div role="status">
        <p className="lt-note">Đang tải video lên… {phase.percent}%</p>
        <progress className="lt-tk-progress" value={phase.percent} max={100} />
      </div>
    );
  }
  if (phase.kind === "starting") {
    return (
      <p className="lt-note" role="status">
        Đang gửi yêu cầu đăng tới TikTok…
      </p>
    );
  }
  if (phase.kind === "error") {
    return (
      <div className="lt-banner lt-banner--error" role="alert">
        <strong>Chưa đăng được</strong>
        {phase.message}
      </div>
    );
  }
  if (phase.kind === "tracking") {
    const s = statusLabel(phase.status);
    if (phase.status === "FAILED") {
      return (
        <div className="lt-banner lt-banner--error" role="alert">
          <strong>{s.text}</strong>
          {failReasonLabel(phase.failReason) ?? "TikTok không đăng được video này."}
        </div>
      );
    }
    return (
      <div className="lt-tk-info" role="status" data-testid="tiktok-status">
        <strong>{s.text}.</strong>{" "}
        {phase.status === "PUBLISH_COMPLETE"
          ? "Video đã có trên hồ sơ TikTok của bạn."
          : "Có thể mất vài phút. Bạn có thể rời trang; trạng thái vẫn được cập nhật ở mục Bài đăng gần đây."}
      </div>
    );
  }
  return null;
}
