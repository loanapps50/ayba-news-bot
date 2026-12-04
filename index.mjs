/**
 * Automated Multi-Bot Bangla Content Poster (7 Themed Bots)
 * - Cleans up expired bot posts (older than 24h) + storage images
 * - Rotates across 7 bots:
 *   1. প্রতিদিন খবর (News)
 *   2. খেলার দুনিয়া (Sports)
 *   3. স্বাস্থ্য কথা (Health & Nutrition with real CC0 photos)
 *   4. টেক বাংলা (Tech & AI)
 *   5. ইসলামিক বার্তা (Short 100-200 char Bangla Quran verses)
 *   6. বিনোদন বার্তা (Entertainment)
 *   7. ব্যবসা ও বাজার (Business & Economy)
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

const HEALTH_TOPICS = [
  {
    en: "fresh fruits vegetables healthy salad",
    bnTitle: "প্রতিদিনের খাবারে রঙিন শাকসবজি ও ফল রাখুন",
    fallbackTip: "প্রতিদিন খাবারে সবুজ শাকসবজি ও তাজা ফল রাখুন। অতিরিক্ত ভাজাপোড়া ও প্রক্রিয়াজাত খাবার এড়িয়ে চললে শরীর সুস্থ ও সতেজ থাকে।",
  },
  {
    en: "drinking clean water glass healthy",
    bnTitle: "সঠিক নিয়মে পর্যাপ্ত পানি পান করুন",
    fallbackTip: "দিনে অন্তত ৮ থেকে ১০ গ্লাস বিশুদ্ধ পানি পান করুন। কোমল পানীয় ও অতিরিক্ত চিনিযুক্ত জুস এড়িয়ে চলুন।",
  },
  {
    en: "healthy breakfast oats egg fruit",
    bnTitle: "সকালের নাশতায় পুষ্টিকর খাবার বেছে নিন",
    fallbackTip: "সকালে ওটস, ডিম বা ফল খেলে সারাদিন শক্তি থাকে। খালি পেটে অতিরিক্ত তেল-মসলাযুক্ত খাবার খাওয়া উচিত নয়।",
  },
  {
    en: "green tea almonds healthy nuts",
    bnTitle: "রক্তচাপ ও হার্ট ভালো রাখতে বাদাম ও গ্রিন টি",
    fallbackTip: "রোজ এক মুঠো কাঠবাদাম বা আখরোট এবং চিনি ছাড়া গ্রিন টি হার্টের জন্য উপকারী। অতিরিক্ত লবণ ও ফাস্টফুড এড়িয়ে চলুন।",
  },
  {
    en: "garlic ginger lemon honey natural",
    bnTitle: "রোগ প্রতিরোধ ক্ষমতা বাড়াতে প্রাকৃতিক খাবার",
    fallbackTip: "আদা, রসুন, লেবু ও হলুদ শরীরের রোগ প্রতিরোধ ক্ষমতা বাড়ায়। রাতে খুব ভারী ও দেরিতে খাবার খাওয়া থেকে বিরত থাকুন।",
  },
  {
    en: "grilled fish salmon healthy meal",
    bnTitle: "প্রোটিন ও ওমেগা-৩ পেতে মাছ খান",
    fallbackTip: "সপ্তাহে অন্তত ২–৩ দিন মাছ খাওয়া স্বাস্থ্যের জন্য ভালো। লাল মাংস ও অতিরিক্ত চর্বিযুক্ত খাবার পরিমিত পরিমাণে খান।",
  },
];

const BOT_PROFILES = [
  {
    key: "protidin_khobor",
    mode: "news",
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
    mode: "news",
    userId: "8ce86e09-5321-4939-a24d-f03e3775a735",
    brandName: "খেলার দুনিয়া",
    badgeText: "খেলার খবর",
    themeIndex: 1,
    photoQueries: ["cricket stadium match", "football soccer stadium ball", "sports stadium"],
    feeds: [gnSearch("ক্রিকেট OR ফুটবল OR খেলা when:2d")],
  },
  {
    key: "sastho_kotha",
    mode: "health",
    userId: "44a618bf-7a85-48f3-a168-976a0823281b",
    brandName: "স্বাস্থ্য কথা",
    badgeText: "স্বাস্থ্য ও পুষ্টি",
    themeIndex: 1,
  },
  {
    key: "tech_bangla",
    mode: "news",
    userId: "a4f18614-2b5a-458c-8647-cc5be2aef92d",
    brandName: "টেক বাংলা",
    badgeText: "টেক আপডেট",
    themeIndex: 3,
    photoQueries: ["laptop technology coding", "smartphone circuit board", "modern computer tech"],
    feeds: [gnSearch("প্রযুক্তি OR এআই OR স্মার্টফোন OR টেক when:3d")],
  },
  {
    key: "islamic_barta",
    mode: "islamic",
    userId: "2f8c99a2-0ecf-4c92-89e5-0ae64a888e44",
    brandName: "ইসলামিক বার্তা",
    badgeText: "কুরআনের বাণী",
    themeIndex: 1,
    photoQueries: ["mosque architecture islam", "islamic mosque dome", "quran mosque light"],
  },
  {
    key: "binodon_barta",
    mode: "news",
    userId: "c8876863-881e-4487-ab52-ad6e3e1a2f71",
    brandName: "বিনোদন বার্তা",
    badgeText: "বিনোদন",
    themeIndex: 4,
    photoQueries: ["cinema film camera stage", "concert music stage lights", "movie theater"],
    feeds: [gnSearch("বিনোদন OR সিনেমা OR নাটক OR সংগীত when:3d")],
  },
  {
    key: "business_bd",
    mode: "news",
    userId: "8a8ea72f-a706-4559-9f8a-c11bdd10f287",
    brandName: "ব্যবসা ও বাজার",
    badgeText: "অর্থনীতি",
    themeIndex: 2,
    photoQueries: ["stock market finance chart", "city business skyscrapers", "money currency bank"],
    feeds: [gnSearch("অর্থনীতি OR ব্যবসা OR শেয়ার বাজার OR ব্যাংক when:3d")],
  },
  {
    key: "ayba_poll",
    mode: "poll",
    userId: "9b1bdcdb-fdd3-4591-969a-4d0c3b68a5a1",
    brandName: "আয়বা পোল",
    badgeText: "ভোট দিন",
    themeIndex: 0,
  },
];

const FUN_POLL_FALLBACKS = [
  {
    question: "সকালের নাশতায় আপনার সবচেয়ে প্রিয় খাবার কোনটি?",
    options: ["পরোটা ও ডিম", "খিচুড়ি ও ভর্তা", "রুটি ও সবজি", "চা ও বিস্কুট"],
  },
  {
    question: "অবসর সময়ে কোনটা করতে বেশি ভালো লাগে?",
    options: ["সিনেমা বা নাটক দেখা", "ক্রিকেট/ফুটবল খেলা", "বই পড়া বা গান শোনা", "বন্ধুদের সাথে আড্ডা"],
  },
  {
    question: "আপনার মতে কোনটি সবচেয়ে বেশি প্রয়োজনীয়?",
    options: ["ভালো ঘুম", "স্বাস্থ্যকর খাবার", "নিয়মিত ব্যায়াম", "মানসিক শান্তি"],
  },
  {
    question: "গরমের দিনে আপনার প্রিয় পানীয় কোনটি?",
    options: ["লেবুর শরবত", "ডাবের পানি", "ঠান্ডা চা/কফি", "লাচ্ছি বা ম্যাঙ্গো জুস"],
  },
];

const PREFERRED_BD_SOURCES = [
  "প্রথম আলো",
  "Prothom Alo",
  "Jugantor",
  "যুগান্তর",
  "Kaler Kantho",
  "কালের কণ্ঠ",
  "The Daily Ittefaq",
  "ইত্তেফাক",
  "Samakal",
  "সমকাল",
  "bdnews24",
  "Jago News",
  "জাগো নিউজ",
  "Dhaka Post",
  "ঢাকা পোস্ট",
  "Somoy News",
  "সময় টিভি",
  "Channel i",
  "BBC",
  "Bangladesh Sangbad Sangstha",
];

const BLOCKED_SOURCES = new Set([
  "Facebook",
  "YouTube",
  "Instagram",
  "TikTok",
  "X",
  "Twitter",
  "Dailyhunt",
  "MSN",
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

async function callLlmText(prompt, maxTokens = 240) {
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
          temperature: 0.4,
          max_tokens: maxTokens,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text && text.length > 15) return text;
      }
    } catch (e) {
      console.warn("DeepSeek call failed:", e.message);
    }
  }

  if (GEMINI_API_KEY) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: maxTokens },
          }),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text && text.length > 15) return text;
      }
    } catch (e) {
      console.warn("Gemini call failed:", e.message);
    }
  }

  return null;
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
      if (!res.ok) continue;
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
        const sourceHash = sha256(headline.toLowerCase());

        allItems.push({
          headline,
          sourceName: sourceName.trim() || "সংবাদ মাধ্যম",
          link: String(item.link || ""),
          pubDate: item.pubDate || new Date().toISOString(),
          pubMs: Number.isNaN(pubMs) ? 0 : pubMs,
          related,
          sourceHash,
        });
      }
    } catch (err) {
      console.warn(`Error parsing RSS ${url}:`, err.message);
    }
  }

  const seen = new Set();
  const unique = [];
  for (const item of allItems.sort((a, b) => {
    const aPref = PREFERRED_BD_SOURCES.some((s) =>
      a.sourceName.toLowerCase().includes(s.toLowerCase())
    )
      ? 1
      : 0;
    const bPref = PREFERRED_BD_SOURCES.some((s) =>
      b.sourceName.toLowerCase().includes(s.toLowerCase())
    )
      ? 1
      : 0;
    if (aPref !== bPref) return bPref - aPref;
    return b.pubMs - a.pubMs;
  })) {
    if (!seen.has(item.sourceHash)) {
      seen.add(item.sourceHash);
      unique.push(item);
    }
  }
  return unique;
}

async function fetchFreeTopicPhoto(queries) {
  const list = Array.isArray(queries) ? queries : [queries];
  const query = list[Math.floor(Math.random() * list.length)];
  try {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(
      query
    )}&license=cc0,pdm&page_size=10`;
    const res = await fetch(url, {
      headers: { "User-Agent": "AybaNewsBot/1.0" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const results = (data?.results || []).filter((r) => r?.url);
    if (results.length === 0) return null;

    const pick = results[Math.floor(Math.random() * results.length)];
    const imgRes = await fetch(pick.url, {
      headers: { "User-Agent": "AybaNewsBot/1.0" },
    });
    if (!imgRes.ok) return null;

    const contentType = imgRes.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) return null;
    const arrayBuf = await imgRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const dataUri = `data:${contentType};base64,${buffer.toString("base64")}`;
    return {
      buffer,
      dataUri,
      contentType,
      ext: contentType.includes("png") ? "png" : "jpg",
      sourceUrl: pick.url,
    };
  } catch (err) {
    console.warn("Openverse photo fetch failed:", err.message);
    return null;
  }
}

const CURATED_ISLAMIC_QUOTES = [
  { text: "নিশ্চয়ই কষ্টের সাথেই রয়েছে স্বস্তি।", ref: "সূরা আল-ইনশিরাহ (৯৪:৬)" },
  { text: "তোমরা আমাকে স্মরণ করো, আমিও তোমাদের স্মরণ করব। আর আমার কৃতজ্ঞতা প্রকাশ করো।", ref: "সূরা আল-বাকারা (২:১৫২)" },
  { text: "আল্লাহ কোনো ব্যক্তিকে তার সাধ্যের অতিরিক্ত দায়িত্ব চাপিয়ে দেন না।", ref: "সূরা আল-বাকারা (২:২৮৬)" },
  { text: "হে আমার রব, আমার জ্ঞান বৃদ্ধি করে দিন।", ref: "সূরা ত্বা-হা (২০:১১৪)" },
  { text: "নিশ্চয়ই আল্লাহ ধৈর্যশীলদের সাথে আছেন।", ref: "সূরা আল-বাকারা (২:১৫৩)" },
  { text: "তোমরা আল্লাহর রহমত থেকে নিরাশ হয়ো না। নিশ্চয়ই আল্লাহ সব গুনাহ ক্ষমা করেন।", ref: "সূরা আয-যুমার (৩৯:৫৩)" },
  { text: "যে ব্যক্তি আল্লাহর ওপর ভরসা করে, তার জন্য আল্লাহই যথেষ্ট।", ref: "সূরা আত-তালাক (৬৫:৩)" },
  { text: "নিশ্চয়ই সালাত মানুষকে অশ্লীল ও মন্দ কাজ থেকে বিরত রাখে।", ref: "সূরা আল-আনকাবুত (২৯:৪৫)" },
  { text: "মুমিনরা তো পরস্পর ভাই-ভাই; অতএব তোমরা তোমাদের ভাইদের মধ্যে মীমাংসা করে দাও।", ref: "সূরা আল-হুজুরাত (৪৯:১০)" },
  { text: "তোমাদের মধ্যে সর্বোত্তম সেই ব্যক্তি, যার চরিত্র সবচেয়ে সুন্দর।", ref: "সহীহ বুখারী" },
  { text: "তোমার ভাইয়ের সাথে হাসিমুখে কথা বলাও একটি সদকা।", ref: "সহীহ তিরমিযী" },
  { text: "যে মানুষের প্রতি দয়া করে না, আল্লাহও তার প্রতি দয়া করেন না।", ref: "সহীহ বুখারী ও মুসলিম" },
  { text: "উত্তম কথা বলাও একটি সদকা (দান)।", ref: "সহীহ বুখারী" },
  { text: "রাগ করো না, রাগ সংবরণ করো—এতেই রয়েছে প্রকৃত শক্তি।", ref: "সহীহ বুখারী" },
  { text: "পবিত্রতা ঈমানের অর্ধেক।", ref: "সহীহ মুসলিম" },
  { text: "দুনিয়াতে এমনভাবে থাকো যেন তুমি একজন মুসাফির বা পথিক।", ref: "সহীহ বুখারী" },
];

async function fetchShortBanglaAyah() {
  const shuffled = [...CURATED_ISLAMIC_QUOTES].sort(() => Math.random() - 0.5);
  return {
    text: shuffled[0].text,
    reference: shuffled[0].ref,
    sourceHash: sha256(`islamic_${shuffled[0].ref}_${shuffled[0].text}`),
  };
}

async function prepareHealthContent(bot, supabase) {
  const today = new Date().toISOString().slice(0, 10);
  const shuffled = [...HEALTH_TOPICS].sort(() => Math.random() - 0.5);

  let chosenTopic = shuffled[0];
  if (supabase) {
    const hashes = shuffled.map((t) => sha256(`health_${today}_${t.en}`));
    const { data: existing } = await supabase
      .from("news_bot_posts")
      .select("source_hash")
      .in("source_hash", hashes);
    const existingSet = new Set((existing || []).map((r) => r.source_hash));
    const fresh = shuffled.find(
      (t) => !existingSet.has(sha256(`health_${today}_${t.en}`))
    );
    if (!fresh) return null;
    chosenTopic = fresh;
  }

  const aiTip = await callLlmText(
    `আপনি একজন বাংলা স্বাস্থ্য ও পুষ্টি পরামর্শদাতা। "${chosenTopic.bnTitle}" বিষয়ে ২–৩ লাইনের সহজ ও বাস্তবসম্মত বাংলা স্বাস্থ্য টিপস লিখুন—কী খাওয়া উচিত এবং কী এড়িয়ে চলা উচিত তা উল্লেখ করুন। কোনো ভূমিকা বা হ্যাশট্যাগ দেবেন না।`,
    220
  );

  const caption = `${aiTip || chosenTopic.fallbackTip}\n\n🥗 স্বাস্থ্য সচেতনতা — ${bot.brandName}`;
  const photo = await fetchFreeTopicPhoto(chosenTopic.en);

  let buffer;
  let contentType = "image/png";
  let ext = "png";
  let sourceUrl = "https://openverse.org";

  if (photo) {
    buffer = photo.buffer;
    contentType = photo.contentType;
    ext = photo.ext;
    sourceUrl = photo.sourceUrl;
  } else {
    buffer = await renderPhotocardPng({
      headline: chosenTopic.bnTitle,
      sourceName: "স্বাস্থ্য ও পুষ্টি বার্তা",
      pubDate: new Date().toISOString(),
      brandName: bot.brandName,
      badgeText: bot.badgeText,
      themeIndex: bot.themeIndex,
    });
  }

  return {
    title: chosenTopic.bnTitle,
    sourceName: "স্বাস্থ্য ও পুষ্টি",
    sourceUrl,
    sourceHash: sha256(`health_${today}_${chosenTopic.en}`),
    caption,
    buffer,
    contentType,
    ext,
  };
}

async function prepareIslamicContent(bot, supabase) {
  const ayah = await fetchShortBanglaAyah();
  if (!ayah) return null;

  if (supabase) {
    const { data: existing } = await supabase
      .from("news_bot_posts")
      .select("source_hash")
      .eq("source_hash", ayah.sourceHash)
      .maybeSingle();
    if (existing) return null;
  }

  const caption = `🕌 ${ayah.text}\n\n📖 ${ayah.reference}`;
  const bgPhoto = bot.photoQueries
    ? await fetchFreeTopicPhoto(bot.photoQueries)
    : null;
  const buffer = await renderPhotocardPng({
    headline: ayah.text,
    sourceName: ayah.reference,
    pubDate: new Date().toISOString(),
    brandName: bot.brandName,
    badgeText: bot.badgeText,
    themeIndex: bot.themeIndex,
    backgroundImageUrl: bgPhoto?.dataUri || null,
  });

  return {
    title: ayah.text,
    sourceName: ayah.reference,
    sourceUrl: "https://alquran.cloud",
    sourceHash: ayah.sourceHash,
    caption,
    buffer,
    contentType: "image/png",
    ext: "png",
  };
}

async function preparePollContent(bot, supabase) {
  let pollData = null;
  const aiRaw = await callLlmText(
    `বাংলায় সোশ্যাল মিডিয়ার ইউজারদের জন্য ১টি মজার, সাধারণ ও আকর্ষণীয় ভোট/পোল প্রশ্ন এবং ৩ থেকে ৪টি সংক্ষিপ্ত অপশন তৈরি করুন।
শুধুমাত্র নিচের JSON ফরম্যাটে উত্তর দিন, কোনো অতিরিক্ত লেখা বা markdown দেবেন না:
{"question":"...","options":["...","...","..."]}`,
    240
  );

  if (aiRaw) {
    try {
      const cleaned = aiRaw.replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(cleaned);
      if (
        typeof parsed?.question === "string" &&
        Array.isArray(parsed?.options) &&
        parsed.options.length >= 2
      ) {
        pollData = {
          question: parsed.question.trim(),
          options: parsed.options.slice(0, 4).map((o) => String(o).trim()).filter(Boolean),
        };
      }
    } catch {
      // fallback below
    }
  }

  if (!pollData || pollData.options.length < 2) {
    pollData =
      FUN_POLL_FALLBACKS[Math.floor(Math.random() * FUN_POLL_FALLBACKS.length)];
  }

  const sourceHash = sha256(`poll_${pollData.question.toLowerCase()}`);
  if (supabase) {
    const { data: existing } = await supabase
      .from("news_bot_posts")
      .select("source_hash")
      .eq("source_hash", sourceHash)
      .maybeSingle();
    if (existing) return null;
  }

  return {
    isPollOnly: true,
    title: pollData.question,
    sourceName: "আয়বা পোল",
    sourceUrl: "https://ayba.app",
    sourceHash,
    caption: "📊 আপনার মতামত দিন নিচের অপশনে ট্যাপ করে!",
    pollQuestion: pollData.question,
    pollOptions: pollData.options,
  };
}

async function prepareNewsContent(bot, supabase) {
  const items = await fetchRssItems(bot.feeds);
  if (items.length === 0) return null;

  let target = items[0];
  if (supabase) {
    const hashes = items.slice(0, 30).map((i) => i.sourceHash);
    const { data: existingRows, error: checkErr } = await supabase
      .from("news_bot_posts")
      .select("source_hash")
      .in("source_hash", hashes);
    if (checkErr) throw checkErr;

    const existingSet = new Set((existingRows || []).map((r) => r.source_hash));
    target = items.find((i) => !existingSet.has(i.sourceHash));
    if (!target) return null;
  }

  const aiSummary = await callLlmText(
    `আপনি "${bot.brandName}" পেজের সম্পাদক। নিচের বাংলা সংবাদের শিরোনাম ও তথ্য পড়ে সাধারণ মানুষের জন্য একদম সহজ ও প্রাঞ্জল বাংলায় ২ লাইনের একটি ছোট পোস্ট লিখুন। কঠিন টেকনিক্যাল বা জটিল শব্দ ব্যবহার করবেন না; নতুন কোনো তথ্য বানাবেন না। শুধু মূল লেখাটি দিন, কোনো হ্যাশট্যাগ বা ভূমিকা নয়।

মূল শিরোনাম: ${target.headline}
অন্যান্য সূত্রের শিরোনাম: ${target.related.join(" | ") || "নেই"}
সংবাদ মাধ্যম: ${target.sourceName}`,
    180
  );

  let caption;
  if (aiSummary) {
    caption = `${aiSummary}\n\n📰 সূত্র: ${target.sourceName}`;
  } else {
    const parts = [`📰 ${target.headline}`];
    if (target.related.length > 0) {
      parts.push("", ...target.related.map((r) => `• ${r}`));
    }
    parts.push("", `সূত্র: ${target.sourceName}`);
    caption = parts.join("\n");
  }

  const bgPhoto = bot.photoQueries
    ? await fetchFreeTopicPhoto(bot.photoQueries)
    : null;

  const buffer = await renderPhotocardPng({
    headline: target.headline,
    sourceName: target.sourceName,
    pubDate: target.pubDate,
    brandName: bot.brandName,
    badgeText: bot.badgeText,
    themeIndex: bot.themeIndex,
    backgroundImageUrl: bgPhoto?.dataUri || null,
  });

  return {
    title: target.headline,
    sourceName: target.sourceName,
    sourceUrl: target.link,
    sourceHash: target.sourceHash,
    caption,
    buffer,
    contentType: "image/png",
    ext: "png",
  };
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
  console.log(`Cleaned up ${data?.length ?? 0} expired bot posts (24h+).`);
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
    const testKey = process.argv.find((a) => a.startsWith("--bot="))?.split("=")[1];
    const bot =
      (testKey && BOT_PROFILES.find((b) => b.key === testKey)) ||
      orderedBots[0];
    console.log(`Dry-run for [${bot.brandName}] (mode=${bot.mode})...`);

    const content =
      bot.mode === "health"
        ? await prepareHealthContent(bot, null)
        : bot.mode === "islamic"
        ? await prepareIslamicContent(bot, null)
        : bot.mode === "poll"
        ? await preparePollContent(bot, null)
        : await prepareNewsContent(bot, null);

    if (!content) {
      console.log("No content generated.");
      return;
    }
    console.log("Title:", content.title);
    console.log("Caption:\n" + content.caption);
    if (content.isPollOnly) {
      console.log("Poll Options:", content.pollOptions);
      return;
    }
    const outPath = path.resolve(`dry-run-${bot.key}.${content.ext}`);
    await fs.writeFile(outPath, content.buffer);
    console.log(`Saved: ${outPath} (${content.buffer.length} bytes)`);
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

  // 2. Pick rotated bot and prepare content
  let chosenBot = null;
  let prepared = null;

  for (const bot of orderedBots) {
    console.log(`Trying [${bot.brandName}] (mode=${bot.mode})...`);
    if (bot.mode === "health") {
      prepared = await prepareHealthContent(bot, supabase);
    } else if (bot.mode === "islamic") {
      prepared = await prepareIslamicContent(bot, supabase);
    } else if (bot.mode === "poll") {
      prepared = await preparePollContent(bot, supabase);
    } else {
      prepared = await prepareNewsContent(bot, supabase);
    }
    if (prepared) {
      chosenBot = bot;
      break;
    }
  }

  if (!chosenBot || !prepared) {
    console.log("Nothing new to post across all bots right now.");
    return;
  }

  console.log(`Posting as [${chosenBot.brandName}]: "${prepared.title}"`);

  let storagePath = null;
  let mediaUrl = null;

  if (!prepared.isPollOnly) {
    // 3. Upload image to Supabase Storage
    storagePath = `photocards/${chosenBot.key}_${Date.now()}_${crypto
      .randomUUID()
      .slice(0, 8)}.${prepared.ext}`;

    const { error: uploadErr } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, prepared.buffer, {
        contentType: prepared.contentType,
        upsert: false,
      });

    if (uploadErr) throw uploadErr;

    const { data: publicUrlData } = supabase.storage
      .from(STORAGE_BUCKET)
      .getPublicUrl(storagePath);
    mediaUrl = publicUrlData.publicUrl;
  }

  // 4. Insert into posts table
  const { data: postRow, error: postErr } = await supabase
    .from("posts")
    .insert({
      creator_id: chosenBot.userId,
      content: prepared.caption,
      post_type: prepared.isPollOnly ? "TEXT" : "IMAGE",
      visibility: "PUBLIC",
    })
    .select("id")
    .single();

  if (postErr) throw postErr;

  // 5. Insert attachment or poll
  if (prepared.isPollOnly) {
    const { data: pollRow, error: pollErr } = await supabase
      .from("post_polls")
      .insert({
        post_id: postRow.id,
        question: prepared.pollQuestion,
      })
      .select("id")
      .single();
    if (pollErr) throw pollErr;

    const optRows = prepared.pollOptions.map((optText, idx) => ({
      poll_id: pollRow.id,
      option_text: optText,
      display_order: idx + 1,
    }));
    const { error: optErr } = await supabase
      .from("post_poll_options")
      .insert(optRows);
    if (optErr) throw optErr;
  } else {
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
  }

  // 6. Record in news_bot_posts for deduplication & 24-hour auto-delete
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { error: trackErr } = await supabase.from("news_bot_posts").insert({
    post_id: postRow.id,
    source_hash: prepared.sourceHash,
    source_name: prepared.sourceName,
    source_url: prepared.sourceUrl,
    title: prepared.title,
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
