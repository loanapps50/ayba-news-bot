/**
 * Automated Bangla News Bot
 * - Cleans up expired bot news posts (older than 24h) + storage images
 * - Fetches latest Bangla news from Google News RSS (BD + India)
 * - Deduplicates against news_bot_posts
 * - Generates a clean Bangla caption (free rule-based or optional free-tier Gemini/DeepSeek)
 * - Renders a 1080x1080 Bangla Photocard PNG
 * - Uploads image to Supabase Storage and inserts into posts + post_attachments
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { XMLParser } from "fast-xml-parser";
import { renderPhotocardPng } from "./photocard.mjs";

const DRY_RUN = process.argv.includes("--dry-run");

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const NEWS_BOT_USER_ID = process.env.NEWS_BOT_USER_ID || "";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || "";
const BRAND_NAME = process.env.NEWS_BOT_BRAND || "AYBA NEWS";
const STORAGE_BUCKET = "news-bot-media";

// Google News Bangla RSS feeds (Bangladesh & general Bangla)
const RSS_FEEDS = [
  "https://news.google.com/rss?hl=bn&gl=BD&ceid=BD:bn",
  "https://news.google.com/rss/search?q=" +
    encodeURIComponent("বাংলাদেশ OR ভারত when:1d") +
    "&hl=bn&gl=BD&ceid=BD:bn",
];

// Exclude social-only/non-newspaper links
const BLOCKED_SOURCES = new Set([
  "Facebook",
  "YouTube",
  "Instagram",
  "TikTok",
  "X",
  "Twitter",
]);

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanHeadline(rawTitle, sourceName) {
  let title = String(rawTitle || "").trim();
  if (sourceName) {
    const suffix = ` - ${sourceName}`;
    if (title.endsWith(suffix)) {
      title = title.slice(0, -suffix.length).trim();
    }
  }
  return title;
}

function extractRelatedBullets(descriptionHtml, mainTitle) {
  const matches = [...String(descriptionHtml || "").matchAll(/<a[^>]*>(.*?)<\/a>/gi)];
  const lines = [];
  for (const m of matches) {
    const text = decodeHtmlEntities(m[1]);
    if (text && text !== mainTitle && !lines.includes(text)) {
      lines.push(text);
    }
    if (lines.length >= 2) break;
  }
  return lines;
}

async function fetchRssItems() {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    processEntities: false,
  });
  const allItems = [];

  for (const url of RSS_FEEDS) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "AybaNewsBot/1.0" },
      });
      if (!res.ok) {
        console.warn(`RSS fetch failed (${res.status}): ${url}`);
        continue;
      }
      const xmlText = await res.text();
      const parsed = parser.parse(xmlText);
      const items = parsed?.rss?.channel?.item;
      if (!items) continue;

      const list = Array.isArray(items) ? items : [items];
      for (const item of list) {
        const sourceName =
          typeof item.source === "object"
            ? item.source["#text"] || ""
            : String(item.source || "");
        if (BLOCKED_SOURCES.has(sourceName.trim())) continue;

        const headline = cleanHeadline(item.title, sourceName);
        if (!headline || headline.length < 12) continue;

        const pubMs = item.pubDate ? Date.parse(item.pubDate) : 0;
        const related = extractRelatedBullets(item.description, headline);
        const normalizedKey = sha256(headline.toLowerCase());

        allItems.push({
          headline,
          sourceName: sourceName.trim() || "সংবাদ মাধ্যম",
          link: String(item.link || ""),
          pubDate: item.pubDate || new Date().toISOString(),
          pubMs: Number.isNaN(pubMs) ? 0 : pubMs,
          related,
          sourceHash: normalizedKey,
        });
      }
    } catch (err) {
      console.warn(`Error parsing RSS ${url}:`, err.message);
    }
  }

  // Deduplicate within batch and sort newest first
  const seen = new Set();
  const unique = [];
  for (const item of allItems.sort((a, b) => b.pubMs - a.pubMs)) {
    if (!seen.has(item.sourceHash)) {
      seen.add(item.sourceHash);
      unique.push(item);
    }
  }
  return unique;
}

async function generateFreeAiSummary(item) {
  const prompt = `নিচের বাংলা সংবাদের শিরোনাম ও তথ্য পড়ে সোশ্যাল মিডিয়ার জন্য ২ থেকে ৩ লাইনের একটি সহজ, নির্ভুল ও আকর্ষণীয় বাংলা পোস্ট লিখুন। নতুন কোনো তথ্য বানাবেন না। শুধু বাংলায় লিখুন, কোনো হ্যাশট্যাগ বা ভূমিকা দেবেন না।

মূল শিরোনাম: ${item.headline}
অন্যান্য সূত্রের শিরোনাম: ${item.related.join(" | ") || "নেই"}
সংবাদ মাধ্যম: ${item.sourceName}`;

  if (GEMINI_API_KEY) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: 220 },
          }),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text && text.length > 20) return text;
      }
    } catch (e) {
      console.warn("Gemini summary failed, using free template:", e.message);
    }
  }

  if (DEEPSEEK_API_KEY) {
    try {
      const res = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "deepseek-chat",
          messages: [{ role: "user", content: prompt }],
          temperature: 0.3,
          max_tokens: 220,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text && text.length > 20) return text;
      }
    } catch (e) {
      console.warn("DeepSeek summary failed, using free template:", e.message);
    }
  }

  return null;
}

async function buildCaption(item) {
  const aiSummary = await generateFreeAiSummary(item);
  if (aiSummary) {
    return `${aiSummary}\n\n📰 সূত্র: ${item.sourceName}`;
  }

  // 100% free rule-based caption
  const parts = [`📰 ${item.headline}`];
  if (item.related.length > 0) {
    parts.push("", ...item.related.map((r) => `• ${r}`));
  }
  parts.push("", `সূত্র: ${item.sourceName}`);
  return parts.join("\n");
}

async function cleanupExpiredPosts(supabase) {
  const { data, error } = await supabase.rpc("cleanup_expired_news_bot_posts");
  if (error) {
    console.warn("Cleanup RPC warning:", error.message);
    return;
  }

  const paths = (data || [])
    .map((row) => row.deleted_storage_path)
    .filter(Boolean);

  if (paths.length > 0) {
    const { error: storageErr } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove(paths);
    if (storageErr) {
      console.warn("Storage cleanup warning:", storageErr.message);
    }
  }
  console.log(`Cleaned up ${data?.length ?? 0} expired bot news posts (24h+).`);
}

async function run() {
  console.log("Fetching latest Bangla news from Google News RSS...");
  const items = await fetchRssItems();
  console.log(`Fetched ${items.length} unique news items.`);

  if (items.length === 0) {
    console.log("No news items found. Exiting.");
    return;
  }

  if (DRY_RUN) {
    const sample = items[0];
    const caption = await buildCaption(sample);
    console.log("\n--- DRY RUN SAMPLE ---");
    console.log("Headline:", sample.headline);
    console.log("Source:", sample.sourceName);
    console.log("PubDate:", sample.pubDate);
    console.log("Caption:\n" + caption);

    const png = await renderPhotocardPng({
      headline: sample.headline,
      sourceName: sample.sourceName,
      pubDate: sample.pubDate,
      brandName: BRAND_NAME,
    });
    const outPath = path.resolve("dry-run-photocard.png");
    await fs.writeFile(outPath, png);
    console.log(`\nSaved dry-run photocard to: ${outPath} (${png.length} bytes)`);
    return;
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !NEWS_BOT_USER_ID) {
    throw new Error(
      "Missing required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, NEWS_BOT_USER_ID"
    );
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // 1. Auto-delete bot posts older than 24 hours
  await cleanupExpiredPosts(supabase);

  // 2. Find the newest news item that hasn't been posted yet
  const hashes = items.slice(0, 30).map((i) => i.sourceHash);
  const { data: existingRows, error: checkErr } = await supabase
    .from("news_bot_posts")
    .select("source_hash")
    .in("source_hash", hashes);

  if (checkErr) throw checkErr;

  const existingSet = new Set((existingRows || []).map((r) => r.source_hash));
  const target = items.find((i) => !existingSet.has(i.sourceHash));

  if (!target) {
    console.log("All latest news items have already been posted. Nothing new.");
    return;
  }

  console.log(`Selected news: "${target.headline}" (${target.sourceName})`);

  // 3. Render Photocard PNG & build caption
  const [pngBuffer, caption] = await Promise.all([
    renderPhotocardPng({
      headline: target.headline,
      sourceName: target.sourceName,
      pubDate: target.pubDate,
      brandName: BRAND_NAME,
    }),
    buildCaption(target),
  ]);

  // 4. Upload PNG to Supabase Storage
  const storagePath = `photocards/${Date.now()}_${crypto.randomUUID().slice(0, 8)}.png`;
  const { error: uploadErr } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, pngBuffer, {
      contentType: "image/png",
      upsert: false,
    });

  if (uploadErr) throw uploadErr;

  const { data: publicUrlData } = supabase.storage
    .from(STORAGE_BUCKET)
    .getPublicUrl(storagePath);
  const mediaUrl = publicUrlData.publicUrl;

  // 5. Insert into posts table (identical to a normal user IMAGE post)
  const { data: postRow, error: postErr } = await supabase
    .from("posts")
    .insert({
      creator_id: NEWS_BOT_USER_ID,
      content: caption,
      post_type: "IMAGE",
      visibility: "PUBLIC",
    })
    .select("id")
    .single();

  if (postErr) throw postErr;

  // 6. Insert into post_attachments table
  const { error: attachErr } = await supabase
    .from("post_attachments")
    .insert({
      post_id: postRow.id,
      media_type: "IMAGE",
      media_url: mediaUrl,
      thumbnail_url: mediaUrl,
      aspect_ratio: 1.0,
      processing_status: "COMPLETED",
      display_order: 1,
    });

  if (attachErr) throw attachErr;

  // 7. Record in news_bot_posts for deduplication & 24-hour auto-delete
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { error: trackErr } = await supabase.from("news_bot_posts").insert({
    post_id: postRow.id,
    source_hash: target.sourceHash,
    source_name: target.sourceName,
    source_url: target.link,
    title: target.headline,
    storage_path: storagePath,
    expires_at: expiresAt,
  });

  if (trackErr) throw trackErr;

  console.log(
    `Posted successfully! post_id=${postRow.id}, expires_at=${expiresAt}`
  );
}

run().catch((err) => {
  console.error("News Bot failed:", err);
  process.exit(1);
});
