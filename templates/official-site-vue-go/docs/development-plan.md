# Official Site Project Development Plan

## Goal

先制作一个真实可运行的官网项目，再将其抽取为 `official-site` 模板包。项目需要能展示产品价值、沉淀变量点、验证响应式与可访问性，并为后续 zip 模板包导入流程服务。

## Information Architecture

- `Hero`: 品牌定位、主转化动作、产品预览图。
- `Capabilities`: 模板资产治理、变量替换、主题/预设组合。
- `Workflow`: 从选择模板包到生成源码的步骤。
- `Template Types`: 展示后续模板库的分类体系。
- `Proof`: 商用质量基线。
- `FAQ`: 解释真实项目如何抽取成模板。
- `Contact`: 下一步转化。

## Design Direction

- Aesthetic: light SaaS workspace, calm but product-led.
- Signature move: first viewport shows a real product workspace preview instead of abstract decoration.
- Tokens: centralized CSS variables for background, surface, ink, muted, accent, line, radius, and shadow.
- Accessibility: one `h1`, landmark navigation, skip link, visible focus states, semantic sections, readable contrast.

## Implementation Phases

1. Project skeleton
   - Vue 3 + Vite + TypeScript frontend.
   - Minimal Go health API backend.
   - `manifest.json` for future template package metadata.

2. Official site MVP
   - Build responsive single-page official site.
   - Add product preview visual asset.
   - Add conversion, proof, FAQ, and contact sections.

3. Quality pass
   - Run TypeScript/Vite build.
   - Check desktop and mobile layouts.
   - Audit keyboard and semantic structure.

4. Template extraction
   - Replace brand-specific content with `$M{...}` variables.
   - Scan variable coverage.
   - Add optional variables for SEO, navigation, section labels, and CTA.
   - Zip `source/` with `manifest.json` into an importable template package.

## Candidate Variables

- `brand.name`
- `brand.headline`
- `brand.tagline`
- `brand.primaryCta`
- `brand.secondaryCta`
- `brand.contactEmail`
- `brand.websiteUrl`
- `seo.title`
- `seo.description`
- `nav.items`
- `sections.capabilities`
- `sections.workflow`

## Definition of Done

- The project can run as a standalone official site.
- The first viewport clearly communicates the product and shows a product preview.
- The source is structured enough to become a reusable template package.
- Variables are identifiable and do not conflict with Vue syntax.
