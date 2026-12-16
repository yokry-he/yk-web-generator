# Login brand asset runbook

## Scope

初始交付的八套主题如下。完整目录随 [login-themes.json](../backend/internal/authn/login-themes.json) 更新。

| Asset ID | Direction | Source | Recommended form side |
| --- | --- | --- | --- |
| `login-studio` | Light 3D digital studio | Original artwork generated with OpenAI ImageGen in this project design session | right |
| `login-canvas` | Abstract creative canvas | Original artwork generated with OpenAI ImageGen in this project design session | right |
| `login-botanical` | Botanical technology | Original artwork generated with OpenAI ImageGen in this project design session | left |
| `login-midnight` | 午夜建筑摄影 | OpenAI ImageGen | right |
| `login-ink` | 山岚水墨 | OpenAI ImageGen | right |
| `login-paper` | 剪纸拼贴 | OpenAI ImageGen | right |
| `login-forest` | 静谧森林 · 晨雾摄影风格 | OpenAI ImageGen | right |
| `login-animation` | 动画世界 · 手绘山城列车 | OpenAI ImageGen | right |

The project owner approved the generated works for use in YK Web Generator. Versioned source PNG files live in `frontend/assets/auth-brand/v1/sources/`; runtime code uses only versioned derivatives below `frontend/public/auth-brand/v1/`.

The manifest records each source and derivative path, SHA-256 hash, MIME type, dimensions, byte count, provenance, usage rights, encoder versions, and reproducible command templates. Generation is a macOS maintainer workflow because it uses `sips`; verification is pure Node.js and runs cross-platform as part of `npm run build`. Generation writes a staging directory and replaces the published directory only after the full catalog verifies, so encoder failures preserve the last known-good assets.

The approved source PNG files retain one `caBX` chunk because it carries their C2PA provenance. The pure Node.js verifier lists every PNG chunk and permits only required PNG structure and color chunks plus this explicitly approved provenance chunk. EXIF and textual chunks such as `eXIf`, `tEXt`, `iTXt`, and `zTXt` are rejected. Runtime JPEG and WebP derivatives do not carry the source provenance payload and remain metadata-free.

## Derivative contract

Each asset has 128, 640, 1024, and 1536 pixel-wide JPEG and WebP derivatives. The approved source is 1536 by 1024, so the pipeline does not upscale to the planned 1600 pixel tier. The current build environment has no AVIF encoder. AVIF is intentionally omitted and the reason is recorded in `manifest.json`; no production dependency was added solely for conversion.

The manifest records for every derivative:

- immutable public path;
- SHA-256 digest;
- MIME type;
- decoded width and height;
- byte size;
- visual focus and recommended form side;
- source provenance, approved usage note, and metadata policy.

JPEG files are re-encoded and passed through `jpegtran -copy none`. WebP files are generated with `cwebp -metadata none`. The verifier rejects JPEG EXIF/ICC/IPTC application segments and WebP EXIF/XMP/ICC chunks, then recalculates every hash, byte count, and decoded dimension.

## Commands

From `frontend/`:

```bash
npm run auth-assets:generate
npm run auth-assets:verify
```

Generation is reproducible on the approved macOS development environment with `sips`, `jpegtran`, and `cwebp`. CI or production builds should run `auth-assets:verify`; regeneration should happen only when an approved source changes.

## 登录主题与毛玻璃

未发布配置时首次打开使用「午夜建筑」。页面共用一张响应式背景图，浏览器按屏宽选择资源。已启用的主题入口使用 128px 缩略图。桌面主题面板位于左下方，手机上排在表单下方。切换主题时保留表单输入和焦点，新图加载后淡入；系统启用减少动态效果时直接切换。午夜主题采用深色玻璃，浅色主题使用浅色玻璃。

主题缩略图下方可调节登录框透明度（0% 为实色衬底，100% 为全透明衬底），初始为 50%。调节只改变登录卡片底色的透明度，保留背景模糊和表单文字。当前页面切换主题时沿用该值。新背景淡入时，主题说明和选中标记短暂淡入，卡片和控件同步过渡主题色。减少动态效果偏好下直接显示最终状态。

## Runtime and failure behavior

`frontend/src/features/auth/brandAssets.ts` reads the shared JSON catalog. It exposes WebP and JPEG `srcset` values, a JPEG fallback, stable image dimensions, and visual focus coordinates. Runtime imports do not reference user-specific or temporary design-session directories.

The image is decorative and uses an empty alternative string. The brand mark has its own accessible name. If every image candidate fails, the media region retains its reserved dimensions and displays the built-in CSS gradient, while password sign-in remains usable.

## 维护与发布

日常新增一套主题只需两处输入：

1. 在 `frontend/assets/auth-brand/v1/sources/` 放入一张 **1536 × 1024 PNG**。文件名与稳定 ID 一致，例如 `login-forest-dawn.png`。
2. 在 [login-themes.json](../backend/internal/authn/login-themes.json) 的 `themes` 数组末尾追加一个对象。下面沿用静谧森林的色板；请按实际作品填写文案、图片来源与使用授权。

```json
{
  "id": "login-forest-dawn",
  "copy": {
    "zh-CN": { "name": "林间晨曦", "description": "晨光穿过溪谷，薄雾沿森林散开。" }
  },
  "focus": { "x": 0.32, "y": 0.5 },
  "mode": "light",
  "tokens": { "accent": "#2b6247", "accentHover": "#193e2d", "glassTransparency": 50 },
  "source": { "provenance": "填写实际图片来源", "useRights": "填写实际使用授权" }
}
```

- ID 使用 `login-` 加小写字母、数字或由短横线分隔的词组，最长 64 个字符。已有发布快照按 ID 引用主题。焦点坐标范围为 0 到 1。可在 `copy` 中补充 `en` 和 `ja`，省略时使用中文名称和说明。
- `defaults.light`、`defaults.dark` 在同一文件内定义文字、输入、边框和毛玻璃的共享 token。每项用 `mode` 选基础值，用 `tokens` 覆盖。透明度取 0 到 100，模糊半径以 px 为单位。顶部的 `defaultId` 用于尚无发布记录的初始配置。
- **开发时**，原图和配置保存后刷新「设置 → 登录页外观」。也可以直接打开 `/settings?tab=loginAppearance`。开发服务器会等待图片生成和校验完成，再让管理页和 Go 发布接口读取同一个快照。仅调整颜色、焦点或文案时同样刷新即可。开发时新加入的主题最初为停用，即使尚无发布记录，也须启用并点「应用到登录页」才会加入访客列表。
- 源图缺失或配置不合法时，设置页会提示检查开发终端。修正并刷新即可重试。已有有效快照时，访客仍可使用先前的主题登录。
- 项目的开发启动器会设置 `YK_DEV_LOGIN_CATALOG`。若手动单独启动 Go 和 Vite，可在 Go 进程环境中将它设为项目下 `frontend/.cache/login-themes.dev.json` 的绝对路径；Vite 运行期间负责生成这个文件。图片编码使用 macOS 的 `sips`、`jpegtran`、`cwebp`。
- **生产交付**仍需重新构建前后端。将自动生成的衍生图和 manifest 随源码纳入版本管理，其他环境可直接校验。正式服务使用编入二进制的目录，部署时请省略开发快照环境变量。

- 「设置 → 登录页外观」需要 `settings.manage` 权限。选中一套主题后可预览、启停、上移、下移或设为默认。停用当前默认项前，先把另一套启用项设为默认。点击「应用到登录页」保存整组配置。
- 未登录访客通过 `GET /api/auth/login-appearance` 获取启用顺序、默认 ID 和修订号。管理员使用带 Cookie 和 CSRF 的 `PUT /api/settings/login-appearance` 发布。并发编辑时旧修订收到 409，重新载入后可对照线上顺序再应用。
- 配置存储需要迁移 010。遇到外观服务不可用或响应损坏，登录页恢复内置外观，账号输入和登录流程仍可使用。已打开的登录页在刷新或再次进入时读取新配置。
