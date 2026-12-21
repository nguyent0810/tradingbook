-- TikTok Direct Post. ADDITIVE ONLY: two new tables. Nothing existing is
-- dropped, renamed or retyped.
-- CreateTable
CREATE TABLE "tiktok_accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "open_id" TEXT NOT NULL,
    "display_name" TEXT,
    "scope" TEXT NOT NULL,
    "access_token_enc" TEXT NOT NULL,
    "refresh_token_enc" TEXT NOT NULL,
    "access_expires_at" TIMESTAMP(3) NOT NULL,
    "refresh_expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tiktok_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tiktok_posts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "publish_id" TEXT,
    "media_url" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "privacy_level" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "fail_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tiktok_posts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tiktok_accounts_user_id_key" ON "tiktok_accounts"("user_id");

-- CreateIndex
CREATE INDEX "tiktok_posts_user_id_created_at_idx" ON "tiktok_posts"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "tiktok_accounts" ADD CONSTRAINT "tiktok_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tiktok_posts" ADD CONSTRAINT "tiktok_posts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
