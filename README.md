# 建筑 AI 每日新闻

一个零依赖 Node 网站，每天自动抓取 Google News RSS 中“建筑 + AI”和 AI 领域新闻，按重要程度排序，并生成每日热点主题。

## 运行

```powershell
npm start
```

打开：

```text
http://localhost:3000
```

## 功能

- 优先抓取建筑、施工、BIM、数字孪生、智慧工地、建筑设计生成式 AI 相关新闻。
- 第二优先抓取通用 AI 新闻。
- 新闻源覆盖 ArchDaily、Dezeen、Construction Dive、ENR、AEC Magazine、BIMplus、The B1M、Autodesk、Parametric Architecture、TechCrunch、The Verge、VentureBeat、MIT Technology Review、Wired、Ars Technica 等站点的定向搜索结果。
- 全部新闻只保留最近三个月内发布的内容，超过三个月的新闻不会展示。
- 按关键词权重、新闻新鲜度、来源主题权重计算 `importance` 分数。
- 每天缓存一次新闻到 `data/news-cache.json`，也可以在页面右上角手动刷新。
- 每日热点只统计北京时间今天和昨天发布的新闻；如果没有符合条件的热点，就不展示热点项。
- 自动生成热点主题，例如 BIM / 数字孪生、智慧工地、AI 监管、AI 投融资等。
