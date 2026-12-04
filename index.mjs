/**
 * Automated Multi-Bot Bangla News Poster
 * - Cleans up expired bot news posts (older than 24h) + storage images
 * - Rotates across 5 themed bot accounts (News, Sports, Tech, Entertainment, Business)
 * - Fetches latest Bangla news from Google News RSS per category
 * - Deduplicates against news_bot_posts
 * - Generates a clean Bangla caption (DeepSeek/Gemini or free template fallback)
 * - Renders a 1080x1080 Bangla Photocard PNG with category badge & theme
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
const FALLBACK_BOT_USER_ID = process.env.NEWS_BOT_USER_ID || "";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || "";
const STORAGE_BUCKET = "news-bot-media";

function gnSearch(query) {
  return (
    "https://news.google.com/rss/search?q=" +
    encodeURIComponent(query) +
    "&hl=bn&gl=BD&ceid=BD:bn"
  );
}

const BOT_PROFILES = [
  {
    key: "protidin_khobor",
    userId: "c1c8526e-a9d1-40cf-a1ed-a5e4fa9a206e",
    brandName: "প্রতিদিন খবর",
    badgeText: "তাজা খবর",
    themeIndex: 0,
    feeds: [
      "https://news.google.com/rss?hl=bn&gl=BD&ceid=BD:bn",
      gnSearch("বাংলাদেশ OR ভারত when:1d"),
    ],
  },
  {
    key: "khelar_duniya",
    userId: "8ce86e09-5321-4939-a24d-f03e3775a735",
    brandName: "খেলার দুনিয়া",
    badgeText: "খেলার খবর",
    themeIndex: 1,
    feeds: [gnSearch("ক্রিকেট OR ফুটবল OR খেলা when:2d")],
  },
  {
    key: "tech_bangla",
    userId: "a4f18614-2b5a-458c-8647-cc5be2aef92d",
    brandName: "টেক বাংলা",
    badgeText: "টেক আপডেট",
    themeIndex: 3,
    feeds: [gnSearch("প্রযুক্তি OR এআই OR স্মার্টফোন OR টেক when:3d")],
  },
  {
    key: "binodon_barta",
    userId: "c8876863-881e-4487-ab52-ad6e3e1a2f71",
    brandName: "বিনোদন বার্তা",
    badgeText: "বিনোদন",
    themeIndex: 4,
    feeds: [gnSearch("বিনোদন OR সিনেমা OR নাটক OR সংগীত when:3d")],
  },
  {
    key: "business_bd",
    userId: "8a8ea72f-a706-4559-9f8a-c11bdd10f287",
    brandName: "ব্যবসা ও বাজার",
    badgeText: "অর্থনীতি",
    themeIndex: 2,
    feeds: [gnSearch("অর্থনীতি OR ব্যবসা OR শেয়ার বাজার OR ব্যাংক when:3d")],
  },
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
  const matches = [
    ...String(descriptionHtml || "").matchAll(/<a[^>]*>(.*?)<\/a>/gi),
  ];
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

async function fetchRssItems(feedUrls) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    processEntities: false,
  });
  const allItems = [];

  for (const url of feedUrls) {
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

async function generateFreeAiSummary(item, categoryLabel) {
  const prompt = `আপনি "${categoryLabel}" পেজের সম্পাদক। নিচের বাংলা সংবাদের শিরোনাম ও তথ্য পড়ে সোশ্যাল মিডিয়ার জন্য ২ থেকে ৩ লাইনের একটি সহজ, নির্ভুল ও আকর্ষণীয় বাংলা পোস্ট লিখুন। নতুন কোনো তথ্য বানাবেন না। শুধু বাংলায় লিখুন, কোনো হ্যাশট্যাগ বা ভূমিকা দেবেন না।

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
      console.warn("Gemini summary failed, using fallback:", e.message);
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
      console.warn("DeepSeek summary failed, using fallback:", e.message);
    }
  }

  return null;
}

async function buildCaption(item, bot) {
  const aiSummary = await generateFreeAiSummary(item, bot.brandName);
  if (aiSummary) {
    return `${aiSummary}\n\n📰 সূত্র: ${item.sourceName}`;
  }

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

function getRotatedBotOrder() {
  const slot = Math.floor(Date.now() / (20 * 60 * 1000));
  const startIdx = slot % BOT_PROFILES.length;
  return [
    ...BOT_PROFILES.slice(startIdx),
    ...BOT_PROFILES.slice(0, startIdx),
  ];
}

async function run() {
  const orderedBots = getRotatedBotOrder();

  if (DRY_RUN) {
    const bot = orderedBots[0];
    console.log(`Dry-run for bot: ${bot.brandName} (${bot.badgeText})`);
    const items = await fetchRssItems(bot.feeds);
    console.log(`Fetched ${items.length} unique news items.`);
    if (items.length === 0) return;

    const sample = items[0];
    const caption = await buildCaption(sample, bot);
    console.log("Headline:", sample.headline);
    console.log("Caption:\n" + caption);

    const png = await renderPhotocardPng({
      headline: sample.headline,
      sourceName: sample.sourceName,
      pubDate: sample.pubDate,
      brandName: bot.brandName,
      badgeText: bot.badgeText,
      themeIndex: bot.themeIndex,
    });
    const outPath = path.resolve("dry-run-photocard.png");
    await fs.writeFile(outPath, png);
    console.log(`Saved dry-run photocard to: ${outPath} (${png.length} bytes)`);
    return;
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      "Missing required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY"
    );
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // 1. Auto-delete bot posts older than 24 hours
  await cleanupExpiredPosts(supabase);

  // 2. Pick the rotated bot and find an unposted news item
  let chosenBot = null;
  let targetItem = null;

  for (const bot of orderedBots) {
    console.log(`Checking RSS for [${bot.brandName}]...`);
    const items = await fetchRssItems(bot.feeds);
    if (items.length === 0) continue;

    const hashes = items.slice(0, 30).map((i) => i.sourceHash);
    const { data: existingRows, error: checkErr } = await supabase
      .from("news_bot_posts")
      .select("source_hash")
      .in("source_hash", hashes);

    if (checkErr) throw checkErr;

    const existingSet = new Set((existingRows || []).map((r) => r.source_hash));
    const unposted = items.find((i) => !existingSet.has(i.sourceHash));

    if (unposted) {
      chosenBot = bot;
      targetItem = unposted;
      break;
    }
  }

  if (!chosenBot || !targetItem) {
    console.log("All latest news items across all bots are already posted.");
    return;
  }

  const creatorId = chosenBot.userId || FALLBACK_BOT_USER_ID;
  console.log(
    `Selected [${chosenBot.brandName}]: "${targetItem.headline}" (${targetItem.sourceName})`
  );

  // 3. Render Photocard PNG & build caption
  const [pngBuffer, caption] = await Promise.all([
    renderPhotocardPng({
      headline: targetItem.headline,
      sourceName: targetItem.sourceName,
      pubDate: targetItem.pubDate,
      brandName: chosenBot.brandName,
      badgeText: chosenBot.badgeText,
      themeIndex: chosenBot.themeIndex,
    }),
    buildCaption(targetItem, chosenBot),
  ]);

  // 4. Upload PNG to Supabase Storage
  const storagePath = `photocards/${chosenBot.key}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.png`;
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

  // 5. Insert into posts table
  const { data: postRow, error: postErr } = await supabase
    .from("posts")
    .insert({
      creator_id: creatorId,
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
    source_hash: targetItem.sourceHash,
    source_name: targetItem.sourceName,
    source_url: targetItem.link,
    title: targetItem.headline,
    storage_path: storagePath,
    expires_at: expiresAt,
  });

  if (trackErr) throw trackErr;

  console.log(
    `Posted successfully by [${chosenBot.brandName}]! post_id=${postRow.id}, expires_at=${expiresAt}`
  );
}

run().catch((err) => {
  console.error("News Bot failed:", err);
  process.exit(1);
});
