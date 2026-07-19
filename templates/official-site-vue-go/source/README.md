# $M{brand.name} Official Site

基于 Vue + Go 的官网模板源码。品牌文案、标题、标语、CTA、联系邮箱与站点 URL 已抽取为 `$M` 模板变量，生成时由后端模板管线注入真实值。

## Run

```bash
cd frontend
npm install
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
- Optional variables: `brand.secondaryCta`, `brand.websiteUrl`, `seo.title`, `seo.description`
- Theme injection: 生成器会按所选主题写出 `frontend/src/theme/generated-tokens.css` 与
  `frontend/src/theme/generatedThemes.ts`；`src/main.ts` 在 `styles.css` 之后引入
  `generated-tokens.css`，因此生成项目默认使用所选主题的 token，模板独立开发时则使用
  仓库内的默认 placeholder 文件。
