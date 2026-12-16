# $M{brand.name} Official Site

基于 Vue + Go 的官网模板源码。品牌文案、标题、标语、CTA、联系邮箱与站点 URL 已抽取为 `$M` 模板变量，生成时由后端模板管线注入真实值。

## Run

```bash
cd frontend
npm ci
npm run dev
```

```bash
cd backend
go run ./cmd/server
```

## Template Extraction Notes

- Template type: `official-site`
- Frontend: Vue 3 + Vite + TypeScript
- Backend: Go standard library HTTP server
- Macro syntax: 使用 `$M` 宏（`namespace.key` 形式）
- Required variables: `brand.name`, `brand.headline`, `brand.tagline`, `brand.primaryCta`, `brand.contactEmail`
- Optional variables: `brand.secondaryCta`, `brand.websiteUrl`, `brand.primaryHref`
- Theme injection: 生成器会按所选主题写出 `frontend/src/theme/generated-tokens.css` 与
  `frontend/src/theme/generatedThemes.ts`；`src/main.ts` 在 `styles.css` 之后引入
  `generated-tokens.css`，因此生成项目默认使用所选主题的 token，模板独立开发时则使用
  仓库内的默认 placeholder 文件。

## 发布官网

在 frontend 运行 `npm ci && npm run build`，将 dist 目录部署在静态站点根路径。对于 Nginx，在站点的 location / 中使用 `try_files $uri $uri/ /index.html;`。其他静态托管平台需启用等价的 SPA 回退，以支持直接访问 /cases、/docs 和 /solutions。Go API 可独立部署。

在工作台填写品牌、联系邮箱、按钮和案例字段。源码中的 CaseView.vue 负责案例页面与配图，index.html 中的 Open Graph 标题和摘要会在构建前写入，分享卡片抓取无需执行 JavaScript。发布前请核对联系邮箱，并在手机宽度检查菜单与行动按钮。
