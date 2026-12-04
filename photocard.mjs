/**
 * Renders a 1080x1080 Bangla News Photocard PNG using Playwright Chromium
 * so Bengali conjuncts (যুক্তবর্ণ) and vowel signs shape accurately.
 */
import { chromium } from "playwright";

const THEMES = [
  {
    bg: "linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #312e81 100%)",
    accent: "#f43f5e",
    badgeText: "#ffffff",
    pillBg: "rgba(244, 63, 94, 0.18)",
    pillBorder: "rgba(244, 63, 94, 0.5)",
  },
  {
    bg: "linear-gradient(135deg, #090d16 0%, #111827 50%, #064e3b 100%)",
    accent: "#10b981",
    badgeText: "#ffffff",
    pillBg: "rgba(16, 185, 129, 0.18)",
    pillBorder: "rgba(16, 185, 129, 0.5)",
  },
  {
    bg: "linear-gradient(135deg, #18181b 0%, #27272a 45%, #7c2d12 100%)",
    accent: "#f97316",
    badgeText: "#ffffff",
    pillBg: "rgba(249, 115, 22, 0.18)",
    pillBorder: "rgba(249, 115, 22, 0.5)",
  },
  {
    bg: "linear-gradient(135deg, #0c1222 0%, #172554 55%, #1e3a8a 100%)",
    accent: "#38bdf8",
    badgeText: "#0c1222",
    pillBg: "rgba(56, 189, 248, 0.18)",
    pillBorder: "rgba(56, 189, 248, 0.5)",
  },
  {
    bg: "linear-gradient(135deg, #1e1b4b 0%, #4c1d95 50%, #701a75 100%)",
    accent: "#e879f9",
    badgeText: "#ffffff",
    pillBg: "rgba(232, 121, 249, 0.18)",
    pillBorder: "rgba(232, 121, 249, 0.5)",
  },
];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBanglaDateTime(dateInput) {
  const date = dateInput ? new Date(dateInput) : new Date();
  try {
    return new Intl.DateTimeFormat("bn-BD", {
      timeZone: "Asia/Dhaka",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toUTCString();
  }
}

export async function renderPhotocardPng({
  headline,
  sourceName,
  pubDate,
  brandName = "AYBA NEWS",
  badgeText = "তাজা খবর",
  themeIndex = null,
  backgroundImageUrl = null,
}) {
  const theme =
    themeIndex !== null && THEMES[themeIndex]
      ? THEMES[themeIndex]
      : THEMES[Math.floor(Math.random() * THEMES.length)];
  const formattedDate = formatBanglaDateTime(pubDate);

  // Adjust font size dynamically based on headline length
  const len = headline.length;
  const fontSize = len > 110 ? 44 : len > 75 ? 52 : 60;

  const bgLayer = backgroundImageUrl
    ? `background-image: linear-gradient(180deg, rgba(10,15,28,0.55) 0%, rgba(10,15,28,0.92) 70%, rgba(10,15,28,0.98) 100%), url('${escapeHtml(backgroundImageUrl)}'); background-size: cover; background-position: center;`
    : `background: ${theme.bg};`;

  const html = `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@500;600;700&family=Noto+Sans+Bengali:wght@600;700;800&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1080px;
      height: 1080px;
      font-family: 'Hind Siliguri', 'Noto Sans Bengali', 'Lohit Bengali', sans-serif;
      color: #f8fafc;
      ${bgLayer}
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 64px;
      position: relative;
      overflow: hidden;
    }
    .glow-top {
      position: absolute;
      top: -160px;
      right: -160px;
      width: 520px;
      height: 520px;
      border-radius: 50%;
      background: ${theme.accent};
      opacity: 0.14;
      filter: blur(90px);
      pointer-events: none;
    }
    .glow-bottom {
      position: absolute;
      bottom: -180px;
      left: -140px;
      width: 480px;
      height: 480px;
      border-radius: 50%;
      background: ${theme.accent};
      opacity: 0.1;
      filter: blur(100px);
      pointer-events: none;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      z-index: 2;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      background: ${theme.pillBg};
      border: 2px solid ${theme.pillBorder};
      padding: 12px 26px;
      border-radius: 999px;
      font-size: 26px;
      font-weight: 700;
      letter-spacing: 0.5px;
      color: #ffffff;
    }
    .dot {
      width: 14px;
      height: 14px;
      border-radius: 50%;
      background: ${theme.accent};
      box-shadow: 0 0 14px ${theme.accent};
    }
    .brand {
      font-size: 26px;
      font-weight: 700;
      letter-spacing: 2px;
      color: rgba(248, 250, 252, 0.78);
    }
    .main {
      z-index: 2;
      display: flex;
      flex-direction: column;
      gap: 28px;
      margin: auto 0;
    }
    .accent-bar {
      width: 96px;
      height: 8px;
      border-radius: 4px;
      background: ${theme.accent};
    }
    .headline {
      font-size: ${fontSize}px;
      font-weight: 700;
      line-height: 1.38;
      color: #ffffff;
      text-shadow: 0 4px 24px rgba(0, 0, 0, 0.45);
      word-break: break-word;
    }
    .footer {
      z-index: 2;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-top: 32px;
      border-top: 2px solid rgba(255, 255, 255, 0.14);
    }
    .source-box {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .source-label {
      font-size: 20px;
      color: rgba(248, 250, 252, 0.6);
      font-weight: 500;
    }
    .source-name {
      font-size: 28px;
      font-weight: 700;
      color: ${theme.accent};
    }
    .date {
      font-size: 22px;
      color: rgba(248, 250, 252, 0.75);
      font-weight: 500;
      text-align: right;
    }
  </style>
</head>
<body>
  <div class="glow-top"></div>
  <div class="glow-bottom"></div>

  <div class="header">
    <div class="badge"><span class="dot"></span>${escapeHtml(badgeText)}</div>
    <div class="brand">${escapeHtml(brandName)}</div>
  </div>

  <div class="main">
    <div class="accent-bar"></div>
    <h1 class="headline">${escapeHtml(headline)}</h1>
  </div>

  <div class="footer">
    <div class="source-box">
      <span class="source-label">সংবাদ সূত্র</span>
      <span class="source-name">${escapeHtml(sourceName || "জাতীয় ও আন্তর্জাতিক সংবাদ")}</span>
    </div>
    <div class="date">${escapeHtml(formattedDate)}</div>
  </div>
</body>
</html>`;

  let browser;
  try {
    browser = await chromium.launch({
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
  } catch {
    // Local dev fallback: use installed Chrome or Edge if Playwright browser isn't downloaded
    for (const channel of ["chrome", "msedge"]) {
      try {
        browser = await chromium.launch({
          channel,
          args: ["--no-sandbox", "--disable-setuid-sandbox"],
        });
        break;
      } catch {
        // try next channel
      }
    }
    if (!browser) throw new Error("No Chromium/Chrome/Edge browser found. Run: npx playwright install chromium");
  }
  try {
    const page = await browser.newPage({
      viewport: { width: 1080, height: 1080 },
      deviceScaleFactor: 1,
    });
    await page.setContent(html, { waitUntil: "networkidle", timeout: 25000 });
    await page.evaluate(() => document.fonts.ready);
    const pngBuffer = await page.screenshot({ type: "png" });
    return pngBuffer;
  } finally {
    await browser.close();
  }
}
