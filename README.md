# 机器人学习研究站

[在线网站](https://mikuz12.github.io/robot-learning-notebook/)

用项目 × 成员矩阵查看机器人学习团队的周报。普通网址显示示例。团队成员从共享填写链接进入，选择姓名就能写周报，无需账号。评分汇总采用总完成任务数 ÷ 总计划任务数，未评分记录不计入分母。

## 部署

- GitHub Pages 从 `main` 分支的 `docs/` 目录发布网页。
- 正式数据由 Worker 保存在共享 D1 数据库。部署后端时绑定 `DB`，应用 `drizzle/` 里的数据库迁移，并设置私有环境变量 `MATRIX_ACCESS_KEY` 和 `MATRIX_TEAM`。前者是 64 位十六进制随机字符串，后者包含 `projects` 和 `members` 两个数组。发布者用网站地址附加 `#team=<key>` 生成团队填写链接。只将此链接转发给需要查看和填写正式周报的成员。
- Worker 的 GitHub Pages 允许来源和前端的 API 地址分别位于 `worker.mjs` 和 `docs/app.js`。

## 本地预览

Node.js 22.13 或以上环境运行 `npm run dev`，然后访问 `http://127.0.0.1:4173/`。本地预览使用测试成员和内存数据库，填写链接的键为 64 个数字 1。测试数据会随服务关闭清空。
