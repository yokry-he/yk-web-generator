# 官网项目开发方案

本阶段先在 `templates/official-site-vue-go/source/` 制作一个真实官网项目。完成后再把品牌文案、CTA、联系方式、SEO、区块内容和主题 token 抽取为 `$M{...}` 变量，并压缩为官网模板包。

## 页面结构

- 首屏：品牌定位、产品价值、主转化按钮、产品工作台预览图。
- 核心能力：模板资产治理、变量安全替换、主题与预设组合。
- 生成流程：选择模板包、配置变量、预览质量、导出项目。
- 模板类型：官网、个人主页、后台管理系统、工具网站、趣味网站。
- 质量基线：变量覆盖率、文件清单、输出路径、主题 token。
- FAQ：解释为什么先做真实项目，以及后续如何抽取模板。
- 联系转化：引导继续制作官网模板包。

## 技术方案

- 前端：Vue 3 + TypeScript + Vite。
- 后端：Go 标准库 HTTP 服务，先提供 `/health`。
- 样式：原生 CSS + CSS Variables，方便后续主题化。
- 资产：`src/assets/product-preview.svg` 作为首屏产品预览视觉资产。
- 模板包描述：`templates/official-site-vue-go/manifest.json`。

## 后续抽取模板包

1. 将真实品牌内容替换为 `$M{namespace.key}`。
2. 扫描项目源文件，生成变量清单。
3. 校验 manifest 声明变量与实际变量是否一致。
4. 保留二进制/视觉资产，只对文本文件做变量替换。
5. 将 `manifest.json` 和 `source/` 打包为 zip。
