import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// 既支持 Vitest 收集，也保留原有的 Node 独立检查入口。
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const projectRoot = resolve(import.meta.dirname, "..");
const routerSource = readFileSync(
  resolve(projectRoot, "src/router/index.ts"),
  "utf8"
);
const routeMetaSource = readFileSync(
  resolve(projectRoot, "src/router/routes.ts"),
  "utf8"
);
const vuePreviewSource = readFileSync(
  resolve(projectRoot, "src/theme/VueComponentThemePreview.vue"),
  "utf8"
);
const reactPreviewSource = readFileSync(
  resolve(projectRoot, "src/theme/ReactComponentThemePreview.vue"),
  "utf8"
);

test("完整主题预览使用独立路由，不进入一级导航", () => {
  assert.match(
    routerSource,
    /path:\s*["']\/themes\/preview["']/,
    "Theme preview must have a real /themes/preview route."
  );

  const viewIdsMatch = routeMetaSource.match(/viewIds\s*=\s*\[([^\]]+)\]/s);
  assert.ok(viewIdsMatch, "routes.ts must declare viewIds.");
  assert.doesNotMatch(
    viewIdsMatch[1],
    /themePreview|themes-preview|theme-preview/,
    "The preview page must not become a top-level sidebar navigation item."
  );
});

for (const [label, source] of [
  ["Vue", vuePreviewSource],
  ["React", reactPreviewSource],
]) {
  test(`${label} 完整预览覆盖主题令牌与组件分类`, () => {
    assert.match(
      source,
      /real-preview-token-grid/,
      `${label} full preview must expose a theme token coverage grid.`
    );
    assert.match(
      source,
      /real-preview-coverage-grid/,
      `${label} full preview must expose component category coverage.`
    );
  });
}
