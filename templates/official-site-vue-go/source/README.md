# Yokry Studio Official Site

一个用于后续抽取为官网模板包的真实 Vue + Go 官网项目。当前阶段保留具体品牌文案，模板化阶段再将品牌、CTA、联系方式、导航和区块内容替换为 `$M{...}` 变量。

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
- Planned macro syntax: `$M{namespace.key}`
- Primary variable candidates: `brand.name`, `brand.headline`, `brand.tagline`, `brand.primaryCta`, `brand.contactEmail`
