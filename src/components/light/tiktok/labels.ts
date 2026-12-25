import type { PrivacyLevel } from "@/lib/tiktok/api";

export const PRIVACY_LABEL: Record<PrivacyLevel, string> = {
  PUBLIC_TO_EVERYONE: "Mọi người",
  MUTUAL_FOLLOW_FRIENDS: "Bạn bè (theo dõi lẫn nhau)",
  FOLLOWER_OF_CREATOR: "Người theo dõi",
  SELF_ONLY: "Chỉ mình tôi",
};

export function statusLabel(status: string): { text: string; tone: "up" | "down" | "warn" } {
  switch (status) {
    case "PUBLISH_COMPLETE":
      return { text: "Đã đăng", tone: "up" };
    case "FAILED":
      return { text: "Thất bại", tone: "down" };
    default:
      return { text: "TikTok đang xử lý", tone: "warn" };
  }
}

const FAIL_REASON: Record<string, string> = {
  auth_removed: "Bạn đã gỡ quyền của ứng dụng trên TikTok.",
  duration_check_failed: "Độ dài video không đạt yêu cầu của TikTok.",
  file_format_check_failed: "TikTok không hỗ trợ định dạng video này.",
  frame_rate_check_failed: "Tốc độ khung hình phải từ 23 đến 60 FPS.",
  picture_size_check_failed: "Kích thước khung hình phải từ 360 đến 4096 px.",
  publish_cancelled: "Bài đăng đã bị huỷ.",
  spam_risk: "TikTok từ chối bài đăng vì rủi ro spam.",
  spam_risk_text: "TikTok từ chối tiêu đề vì rủi ro spam.",
  spam_risk_too_many_posts: "Tài khoản đã đạt giới hạn số bài đăng trong ngày.",
  spam_risk_user_banned_from_posting: "Tài khoản TikTok này đang bị hạn chế đăng bài.",
  video_pull_failed: "TikTok không tải được video. Hãy thử lại.",
  unconfirmed: "Chưa xác nhận được: bài có thể đã lên TikTok. Hãy kiểm tra trên TikTok trước khi đăng lại.",
  internal: "TikTok gặp lỗi nội bộ. Hãy thử lại sau.",
};

export function failReasonLabel(reason: string | null): string | null {
  if (!reason) return null;
  return FAIL_REASON[reason] ?? API_ERROR[reason] ?? `TikTok báo lỗi: ${reason}`;
}

const API_ERROR: Record<string, string> = {
  unauthorized: "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.",
  not_configured: "Tính năng TikTok chưa được cấu hình trên máy chủ.",
  not_connected: "Bạn chưa kết nối tài khoản TikTok.",
  reconnect_required: "Kết nối TikTok đã hết hạn. Hãy kết nối lại.",
  access_token_invalid: "Kết nối TikTok không còn hiệu lực. Hãy kết nối lại.",
  scope_not_authorized: "Ứng dụng chưa được cấp quyền đăng video. Hãy kết nối lại và đồng ý quyền đăng.",
  scope_missing: "Bạn chưa cấp quyền đăng video nên chưa kết nối được.",
  denied: "Bạn đã huỷ kết nối với TikTok.",
  state_mismatch: "Phiên kết nối không hợp lệ. Hãy thử lại.",
  exchange_failed: "Không hoàn tất được kết nối với TikTok. Hãy thử lại.",
  spam_risk_too_many_posts: "Tài khoản đã đạt giới hạn số bài đăng trong ngày. Hãy thử lại sau.",
  spam_risk_user_banned_from_posting: "Tài khoản TikTok này đang bị hạn chế đăng bài. Hãy thử lại sau.",
  reached_active_user_cap: "Ứng dụng đã đạt giới hạn người dùng trong ngày. Hãy thử lại sau.",
  unaudited_client_can_only_post_to_private_accounts:
    "Ứng dụng đang chờ TikTok xét duyệt nên chỉ đăng được lên tài khoản TikTok để chế độ riêng tư.",
  privacy_level_option_mismatch: "Chế độ hiển thị không còn khả dụng. Hãy tải lại trang và chọn lại.",
  url_ownership_unverified: "Máy chủ chưa xác minh tên miền với TikTok.",
  rate_limit_exceeded: "Thao tác quá nhanh. Hãy đợi một phút rồi thử lại.",
  storage_not_configured: "Kho lưu video chưa được cấu hình trên máy chủ.",
  invalid_media: "Tệp video không hợp lệ. Hãy chọn lại.",
  tiktok_unreachable: "Không kết nối được tới TikTok. Hãy thử lại sau.",
};

export function apiErrorLabel(code: string | null | undefined): string {
  if (!code) return "Đã xảy ra lỗi. Hãy thử lại.";
  return API_ERROR[code] ?? `Đã xảy ra lỗi (${code}). Hãy thử lại.`;
}
