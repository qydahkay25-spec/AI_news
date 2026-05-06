import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");
const dataDir = path.join(__dirname, "data");
const cacheFile = path.join(dataDir, "news-cache.json");
const PORT = Number(process.env.PORT || 3000);
const ONE_DAY = 24 * 60 * 60 * 1000;
const MAX_NEWS_AGE_DAYS = 92;
const CACHE_VERSION = 4;
const HOT_TOPIC_TIMEZONE = "Asia/Shanghai";

function googleNewsSearchUrl(query) {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`;
}

function googleFeed(tier, weight, query) {
  return {
    tier,
    weight,
    query,
    url: googleNewsSearchUrl(query)
  };
}

const feeds = [
  googleFeed("建筑 + AI", 72, "architecture AI OR artificial intelligence built environment"),
  googleFeed("建筑 + AI", 70, "construction AI robotics BIM digital twin"),
  googleFeed("建筑 + AI", 68, "建筑 人工智能 建设 BIM 智慧工地"),
  googleFeed("建筑 + AI", 68, "site:archdaily.com architecture AI"),
  googleFeed("建筑 + AI", 67, "site:dezeen.com architecture artificial intelligence"),
  googleFeed("建筑 + AI", 67, "site:constructiondive.com construction AI"),
  googleFeed("建筑 + AI", 66, "site:enr.com construction technology AI"),
  googleFeed("建筑 + AI", 66, "site:aecmag.com AI BIM architecture"),
  googleFeed("建筑 + AI", 66, "site:bimplus.co.uk AI BIM construction"),
  googleFeed("建筑 + AI", 65, "site:theb1m.com AI construction"),
  googleFeed("建筑 + AI", 65, "site:autodesk.com construction cloud AI BIM"),
  googleFeed("建筑 + AI", 65, "site:parametric-architecture.com AI architecture"),
  googleFeed("AI", 45, "artificial intelligence latest breakthrough regulation funding"),
  googleFeed("AI", 43, "人工智能 最新 模型 监管 投融资"),
  googleFeed("AI", 43, "site:techcrunch.com artificial intelligence"),
  googleFeed("AI", 42, "site:theverge.com artificial intelligence AI"),
  googleFeed("AI", 42, "site:venturebeat.com AI artificial intelligence"),
  googleFeed("AI", 42, "site:technologyreview.com artificial intelligence"),
  googleFeed("AI", 41, "site:wired.com artificial intelligence"),
  googleFeed("AI", 41, "site:arstechnica.com artificial intelligence")
];

const keywordWeights = [
  ["建筑", 16],
  ["architecture", 16],
  ["construction", 15],
  ["built environment", 14],
  ["BIM", 14],
  ["digital twin", 13],
  ["智慧工地", 13],
  ["robotics", 11],
  ["机器人", 11],
  ["城市", 8],
  ["urban", 8],
  ["AI", 8],
  ["人工智能", 8],
  ["model", 5],
  ["模型", 5],
  ["regulation", 5],
  ["监管", 5],
  ["funding", 4],
  ["融资", 4],
  ["launch", 4],
  ["发布", 4]
];

let cache = null;
let refreshInFlight = null;

function escapeHtml(value = "") {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function decodeHtml(value = "") {
  return value
    .replace(/<!\[CDATA\[(.*?)\]\]>/gs, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function stripTags(value = "") {
  return decodeHtml(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function getTag(block, tag) {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeHtml(match[1]).trim() : "";
}

function sourceFromLink(link) {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return "Google News";
  }
}

function parseItems(xml, feed) {
  return [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((match) => {
    const block = match[0];
    const rawTitle = stripTags(getTag(block, "title"));
    const link = stripTags(getTag(block, "link"));
    const description = stripTags(getTag(block, "description"));
    const pubDate = stripTags(getTag(block, "pubDate"));
    const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i);
    const taggedSource = sourceMatch ? stripTags(sourceMatch[1]) : "";
    const titleSourceMatch = rawTitle.match(/^(.*?)\s+-\s+([^-\n]{2,80})$/);
    const source = taggedSource || titleSourceMatch?.[2]?.trim() || sourceFromLink(link);
    const title = titleSourceMatch ? titleSourceMatch[1].trim() : rawTitle;
    return {
      id: `${title}-${link}`.toLowerCase(),
      title,
      link,
      summary: description,
      source,
      publishedAt: pubDate ? new Date(pubDate).toISOString() : new Date().toISOString(),
      tier: feed.tier,
      feedQuery: feed.query,
      baseWeight: feed.weight
    };
  }).filter((item) => item.title && item.link);
}

function scoreItem(item) {
  const haystack = `${item.title} ${item.summary}`.toLowerCase();
  let score = item.baseWeight;

  for (const [keyword, weight] of keywordWeights) {
    if (haystack.includes(keyword.toLowerCase())) score += weight;
  }

  const ageHours = Math.max(0, (Date.now() - new Date(item.publishedAt).getTime()) / 36e5);
  score += Math.max(0, 24 - ageHours) * 0.7;

  if (/exclusive|独家|first|首次|breakthrough|突破|major|重大/i.test(haystack)) score += 8;
  if (/opinion|观点|评论/i.test(haystack)) score -= 5;

  return Math.round(Math.min(100, Math.max(0, score)));
}

function dedupe(items) {
  const seen = new Map();
  for (const item of items) {
    const key = item.title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .split(" ")
      .filter(Boolean)
      .slice(0, 10)
      .join(" ");
    const current = seen.get(key);
    if (!current || item.importance > current.importance) seen.set(key, item);
  }
  return [...seen.values()];
}

function dateKeyInHotTimezone(value) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: HOT_TOPIC_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(value));
}

function hotWindowDateKeys() {
  const now = new Date();
  return new Set([
    dateKeyInHotTimezone(now),
    dateKeyInHotTimezone(new Date(now.getTime() - ONE_DAY))
  ]);
}

function hasStaleYear(item) {
  const currentYear = new Date().getFullYear();
  const text = `${item.title} ${item.summary}`;
  const years = [...text.matchAll(/(?<!\d)(20\d{2})(?!\d)/g)].map((match) => Number(match[1]));
  return years.some((year) => year < currentYear - 1);
}

function isTodayOrYesterday(value) {
  return hotWindowDateKeys().has(dateKeyInHotTimezone(value));
}

function isWithinMaxNewsAge(value) {
  const publishedTime = new Date(value).getTime();
  if (!Number.isFinite(publishedTime)) return false;
  return Date.now() - publishedTime <= MAX_NEWS_AGE_DAYS * ONE_DAY;
}

function buildHotTopics(items) {
  const recentItems = items.filter((item) => item.isRecent && !item.hasStaleYear);
  const phrases = [
    ["BIM / 数字孪生", /bim|digital twin|数字孪生/i],
    ["智慧工地与施工自动化", /智慧工地|construction|site|robotics|机器人|施工/i],
    ["建筑设计生成式 AI", /architecture|architectural|设计|render|generative/i],
    ["AI 模型与产品发布", /model|模型|launch|发布|openai|google|anthropic|meta/i],
    ["AI 监管与行业政策", /regulation|policy|监管|政策|copyright|安全/i],
    ["AI 投融资与商业化", /funding|融资|investment|收购|acquisition|revenue/i]
  ];

  return phrases.map(([name, pattern]) => {
    const matched = recentItems.filter((item) => pattern.test(`${item.title} ${item.summary}`));
    const heat = matched.reduce((sum, item) => sum + item.importance, 0);
    return {
      name,
      count: matched.length,
      heat,
      topStory: matched[0]?.title || ""
    };
  }).filter((topic) => topic.count > 0).sort((a, b) => b.heat - a.heat).slice(0, 5);
}

function buildSourceStats(items) {
  const counts = new Map();
  for (const item of items) {
    counts.set(item.source, (counts.get(item.source) || 0) + 1);
  }

  return [...counts.entries()]
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source))
    .slice(0, 12);
}

async function fetchFeed(feed) {
  const response = await fetch(feed.url, {
    headers: {
      "user-agent": "AInews/1.0 (+daily architecture AI news monitor)"
    }
  });
  if (!response.ok) throw new Error(`${feed.query}: HTTP ${response.status}`);
  return parseItems(await response.text(), feed);
}

async function loadCache() {
  if (cache) return cache;
  if (!existsSync(cacheFile)) return null;
  try {
    cache = JSON.parse(await readFile(cacheFile, "utf8"));
    return cache;
  } catch {
    return null;
  }
}

async function saveCache(payload) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(cacheFile, JSON.stringify(payload, null, 2), "utf8");
}

async function refreshNews(force = false) {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const oldCache = await loadCache();
    const hasUsableCache = oldCache
      && oldCache.cacheVersion === CACHE_VERSION
      && Array.isArray(oldCache.items)
      && oldCache.items.length > 0;
    const freshEnough = hasUsableCache && Date.now() - new Date(oldCache.updatedAt).getTime() < ONE_DAY;
    if (!force && freshEnough) return oldCache;

    const results = await Promise.allSettled(feeds.map(fetchFeed));
    const fetchedItems = results.flatMap((result) => result.status === "fulfilled" ? result.value : []);
    const errors = results
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason.message);

    const recentEnoughItems = fetchedItems.filter((item) => isWithinMaxNewsAge(item.publishedAt));

    const scored = dedupe(recentEnoughItems.map((item) => ({
      ...item,
      isRecent: isTodayOrYesterday(item.publishedAt),
      hasStaleYear: hasStaleYear(item),
      importance: scoreItem(item)
    }))).sort((a, b) => b.importance - a.importance || new Date(b.publishedAt) - new Date(a.publishedAt));

    if (!scored.length && hasUsableCache) {
      return { ...oldCache, errors: ["本次刷新失败，正在展示上次缓存。", ...errors] };
    }

    const payload = {
      cacheVersion: CACHE_VERSION,
      updatedAt: new Date().toISOString(),
      nextRefreshAt: new Date(Date.now() + ONE_DAY).toISOString(),
      total: scored.length,
      errors,
      maxNewsAgeDays: MAX_NEWS_AGE_DAYS,
      hotTopicWindow: "北京时间今天和昨天",
      sourceStats: buildSourceStats(scored),
      hotTopics: buildHotTopics(scored),
      items: scored.slice(0, 80)
    };

    if (scored.length) {
      cache = payload;
      await saveCache(payload);
    }

    return payload;
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

async function sendFile(response, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8"
  };

  try {
    const body = await readFile(filePath);
    response.writeHead(200, { "content-type": contentTypes[ext] || "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`);

  if (url.pathname === "/api/news") {
    try {
      const payload = await refreshNews(url.searchParams.get("refresh") === "1");
      response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(payload));
    } catch (error) {
      response.writeHead(500, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }

  const safePath = url.pathname === "/" ? "/index.html" : url.pathname;
  const resolved = path.normalize(path.join(publicDir, safePath));
  if (!resolved.startsWith(publicDir)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  await sendFile(response, resolved);
});

server.listen(PORT, () => {
  console.log(`AInews is running at http://localhost:${PORT}`);
  refreshNews().catch((error) => console.warn(`Initial news refresh failed: ${error.message}`));
});

setInterval(() => {
  refreshNews(true).catch((error) => console.warn(`Scheduled news refresh failed: ${error.message}`));
}, ONE_DAY);
