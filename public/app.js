const state = {
  items: [],
  hotTopics: [],
  filter: "all"
};

const statusText = document.querySelector("#statusText");
const updatedAt = document.querySelector("#updatedAt");
const totalCount = document.querySelector("#totalCount");
const hotTopics = document.querySelector("#hotTopics");
const newsList = document.querySelector("#newsList");
const activeFilterLabel = document.querySelector("#activeFilterLabel");
const refreshButton = document.querySelector("#refreshButton");
const template = document.querySelector("#newsTemplate");

function formatDate(value) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function getFilteredItems() {
  if (state.filter === "all") return state.items;
  if (state.filter === "hot") {
    return state.items.filter((item) => item.isRecent && !item.hasStaleYear && item.importance >= 80).slice(0, 20);
  }
  return state.items.filter((item) => item.tier === state.filter);
}

function renderTopics() {
  hotTopics.replaceChildren();

  if (!state.hotTopics.length) {
    hotTopics.innerHTML = '<p class="empty">今天和昨天暂无热点新闻。</p>';
    return;
  }

  for (const topic of state.hotTopics) {
    const node = document.createElement("article");
    node.className = "topic";
    node.innerHTML = `
      <div class="topic-top">
        <strong>${topic.name}</strong>
        <b>${Math.round(topic.heat)}</b>
      </div>
      <p>${topic.count} 条相关新闻 · ${topic.topStory || "等待更多新闻"}</p>
    `;
    hotTopics.append(node);
  }
}

function renderNews() {
  const items = getFilteredItems();
  newsList.replaceChildren();
  activeFilterLabel.textContent = state.filter === "all" ? "全部新闻" : state.filter === "hot" ? "今天 / 昨天热点" : state.filter;

  if (!items.length) {
    newsList.innerHTML = '<p class="empty">当前筛选下暂无新闻。</p>';
    return;
  }

  for (const item of items) {
    const node = template.content.cloneNode(true);
    const link = node.querySelector(".news-link");
    link.href = item.link;
    node.querySelector(".score").textContent = item.importance;
    node.querySelector(".tier").textContent = item.tier;
    node.querySelector(".source").textContent = item.source;
    node.querySelector(".date").textContent = formatDate(item.publishedAt);
    node.querySelector("h3").textContent = item.title;
    node.querySelector("p").textContent = item.summary || item.feedQuery;
    newsList.append(node);
  }
}

function render(payload) {
  state.items = payload.items || [];
  state.hotTopics = payload.hotTopics || [];

  statusText.textContent = payload.errors?.length
    ? payload.errors[0]
    : "已过滤三个月内新闻，并按建筑 AI 优先级和重要程度排序。";
  updatedAt.textContent = `更新时间：${formatDate(payload.updatedAt)}`;
  totalCount.textContent = `新闻数：${payload.total || state.items.length}`;

  renderTopics();
  renderNews();
}

async function loadNews(force = false) {
  refreshButton.disabled = true;
  statusText.textContent = force ? "正在刷新最新新闻..." : "正在获取今日新闻...";

  try {
    const response = await fetch(`/api/news${force ? "?refresh=1" : ""}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    render(await response.json());
  } catch (error) {
    statusText.textContent = `获取失败：${error.message}`;
    newsList.innerHTML = '<p class="empty">请确认本机服务正在运行，并且网络可以访问新闻源。</p>';
  } finally {
    refreshButton.disabled = false;
  }
}

document.querySelectorAll(".filter").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelector(".filter.is-active")?.classList.remove("is-active");
    button.classList.add("is-active");
    state.filter = button.dataset.filter;
    renderNews();
  });
});

refreshButton.addEventListener("click", () => loadNews(true));

loadNews();
