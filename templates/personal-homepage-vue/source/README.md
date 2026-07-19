# Personal Homepage Vue

个人主页模板源码。姓名、头衔、简介、邮箱与社交链接已抽取为 `$M` 模板变量（`profile.*`），生成时由后端模板管线注入真实值；项目、文章、时间线等内容数组保留为模板默认内容。

## Stack

- Vue 3
- Vite
- TypeScript
- Vue Router
- CSS variables

## Run

```bash
npm install
npm run dev
```

## Template Extraction Notes

> 本目录保留为可独立运行的 legacy Vue 示例，用于兼容性构建检查；Builder 的 canonical `personal-site@1.0.0` 模板、8 路由文档、主题、组件和资产清单位于主项目 package/catalog，不应从本示例反向同步或覆盖。

- 个人信息、项目、文章、技术栈和时间线集中在 `src/data/profileContent.ts`，其中 `profile.*` 字段已宏化。
- 路由集中在 `src/router/index.ts`，当前包含首页、简历页、项目页和照片墙页。
- 样式 token 集中在 `src/styles.css` 的 `:root` 和 `[data-theme='dark']`。
- Required variables: `profile.name`, `profile.title`, `profile.bio`, `profile.email`。
- Optional variables: `profile.location`, `profile.headline`, `profile.availability`, `profile.social.github`, `profile.social.x`, `profile.social.linkedin`。
- Theme injection: 生成器按所选主题写出 `src/theme/generated-tokens.css` 与 `src/theme/generatedThemes.ts`；`src/main.ts` 在 `styles.css` 之后引入 `generated-tokens.css`，模板独立开发时使用仓库内的默认占位文件。

## Pages

- `/`: 个人主页入口，包含介绍、精选作品、写作、技术栈和联系区。
- `/resume`: 简历页面，包含关键数字、工作经历、能力矩阵和教育背景。
- `/projects`: 项目页面，包含更完整的案例展示、挑战、结果、指标和技术栈。
- `/gallery`: 照片墙页面，当前使用 CSS 生成视觉占位，后续可替换为真实图片资产。

Builder 官方模板另包含 `/projects/:slug`、`/notes`、`/about`、`/contact`，并通过 003 persistence 与显式 `template-sync` 提供“直接使用”及“创建并编辑”。完整运维与验收说明见主项目 `docs/personal-site-package-runbook.md`。
