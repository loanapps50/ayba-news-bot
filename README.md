# Ayba Automated Bangla News Bot

Automated Bangla news bot that fetches latest Bangla news from Google News RSS, renders a 1080×1080 photocard PNG, posts to Supabase (`posts` + `post_attachments`), and auto-deletes bot posts after 24 hours.

## Required GitHub Actions Secrets
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NEWS_BOT_USER_ID`
- `DEEPSEEK_API_KEY` *(optional)*
