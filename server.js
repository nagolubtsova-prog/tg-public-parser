const express = require("express");
const axios = require("axios");
const cheerio = require("cheerio");

const app = express();
app.use(express.json({ limit: "2mb" }));

const PORT = process.env.PORT || 3000;
const API_TOKEN = process.env.API_TOKEN || "";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36";

const TG_SCAN_BASE = "https://t.me/s/";
const TG_POST_BASE = "https://t.me/";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeChannel(input) {
  if (!input) return "";
  let s = String(input).trim();
  if (s.startsWith("@")) s = s.slice(1);
  s = s.replace(/^https?:\/\/t\.me\//, "");
  s = s.replace(/^t\.me\//, "");
  s = s.replace(/^s\//, "");
  s = s.replace(/\/+$/, "");
  if (s.includes("/")) s = s.split("/")[0];
  return s;
}

function parseCompactNumber(text) {
  if (!text) return null;
  const s = String(text).trim().replace(/\s/g, "").replace(",", ".");
  const m = s.match(/^(\d+(\.\d+)?)([KM])?$/i);
  if (!m) {
    const digits = s.replace(/[^\d]/g, "");
    return digits ? Number(digits) : null;
  }
  const num = Number(m[1]);
  const suf = (m[3] || "").toUpperCase();
  if (suf === "K") return Math.round(num * 1000);
  if (suf === "M") return Math.round(num * 1000000);
  return Math.round(num);
}

async function fetchHtml(url, attempt = 1) {
  try {
    const res = await axios.get(url, {
      headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.8" },
      timeout: 25000,
    });
    return res.data;
  } catch (e) {
    if (attempt < 3) {
      await sleep(800 * attempt);
      return fetchHtml(url, attempt + 1);
    }
    throw e;
  }
}

function isoInRange(iso, start, end) {
  if (!iso) return true;
  const d = new Date(iso);
  return d >= start && d <= end;
}

function extractScanPosts(html, channel) {
  const $ = cheerio.load(html);
  const out = [];

  $(".tgme_widget_message_wrap").each((_, wrap) => {
    const msg = $(wrap).find(".tgme_widget_message");
    const dataPost = msg.attr("data-post") || "";
    const postId = dataPost.includes("/") ? dataPost.split("/")[1] : "";
    const postUrl = postId ? `${TG_POST_BASE}${channel}/${postId}` : "";
    const text = msg.find(".tgme_widget_message_text").text().trim();

    const timeEl = msg.find("time.time");
    const title = timeEl.attr("title") || "";
    const dt = title ? new Date(title) : null;
    const dateIso = dt && !isNaN(dt.getTime()) ? dt.toISOString() : "";

    const viewsText = msg.find(".tgme_widget_message_views").text().trim();
    const views = parseCompactNumber(viewsText);

    let thumbUrl = "";
    const photo = msg.find(".tgme_widget_message_photo_wrap").first();
    if (photo && photo.length) {
      const style = photo.attr("style") || "";
      const m = style.match(/url\(['"]?(.*?)['"]?\)/i);
      if (m && m[1]) thumbUrl = m[1];
    }

    out.push({
      channel,
      postId,
      postUrl,
      dateIso,
      textShort: text.slice(0, 5000),
      thumbUrl,
      views,
      reactions: {},
      reactionsTotal: null,
      forwards: null,
      replies: null,
      metricsStatus: "PARTIAL",
    });
  });

  return out;
}

app.get("/health", (_, res) => res.json({ ok: true }));

app.post("/parse", async (req, res) => {
  try {
    const token = req.headers["x-api-token"] || "";
    if (API_TOKEN && token !== API_TOKEN) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }

    const {
      channels,
      startDate,
      endDate,
      maxPostsPerChannel = 1000,
    } = req.body || {};

    if (!Array.isArray(channels) || channels.length === 0) {
      return res.status(400).json({ ok: false, error: "channels[] is required" });
    }

    const maxP = Math.min(Number(maxPostsPerChannel) || 1000, 1000);
    const start = startDate ? new Date(startDate + "T00:00:00Z") : new Date("1970-01-01");
    const end = endDate ? new Date(endDate + "T23:59:59Z") : new Date("2100-01-01");

    const postsAll = [];

    for (const raw of channels) {
      const channel = normalizeChannel(raw);
      if (!channel) continue;

      const scanUrl = TG_SCAN_BASE + encodeURIComponent(channel);
      const scanHtml = await fetchHtml(scanUrl);
      let posts = extractScanPosts(scanHtml, channel);

      posts = posts.filter((p) => isoInRange(p.dateIso, start, end)).slice(0, maxP);
      postsAll.push(...posts);
    }

    res.json({ ok: true, count: postsAll.length, posts: postsAll });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message || String(e) });
  }
});

app.listen(PORT, () => console.log("Server started on port", PORT));
