# Login brand asset runbook

## Scope

The standalone Vue login page ships three built-in visual directions:

| Asset ID | Direction | Source | Recommended form side |
| --- | --- | --- | --- |
| `login-studio` | Light 3D digital studio | Original artwork generated with OpenAI ImageGen in this project design session | right |
| `login-canvas` | Abstract creative canvas | Original artwork generated with OpenAI ImageGen in this project design session | right |
| `login-botanical` | Botanical technology | Original artwork generated with OpenAI ImageGen in this project design session | left |

The project owner approved all three generated works for use in YK Web Generator. Versioned source PNG files live in `frontend/assets/auth-brand/v1/sources/`; runtime code uses only versioned derivatives below `frontend/public/auth-brand/v1/`.

The manifest records each source and derivative path, SHA-256 hash, MIME type, dimensions, byte count, provenance, usage rights, encoder versions, and reproducible command templates. Generation is a macOS maintainer workflow because it uses `sips`; verification is pure Node.js and runs cross-platform as part of `npm run build`. Generation writes a staging directory and replaces the published directory only after the full catalog verifies, so encoder failures preserve the last known-good assets.

The approved source PNG files retain one `caBX` chunk because it carries their C2PA provenance. The pure Node.js verifier lists every PNG chunk and permits only required PNG structure and color chunks plus this explicitly approved provenance chunk. EXIF and textual chunks such as `eXIf`, `tEXt`, `iTXt`, and `zTXt` are rejected. Runtime JPEG and WebP derivatives do not carry the source provenance payload and remain metadata-free.

## Derivative contract

Each asset has 640, 1024, and 1536 pixel-wide JPEG and WebP derivatives. The approved source is 1536 by 1024, so the pipeline does not upscale to the planned 1600 pixel tier. The current build environment has no AVIF encoder. AVIF is intentionally omitted and the reason is recorded in `manifest.json`; no production dependency was added solely for conversion.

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

## Runtime and failure behavior

`frontend/src/features/auth/brandAssets.ts` is the runtime catalog. It exposes WebP and JPEG `srcset` values, a JPEG fallback, stable image dimensions, and visual focus coordinates. Runtime imports do not reference user-specific or temporary design-session directories.

The image is decorative and uses an empty alternative string. The brand mark has its own accessible name. If every image candidate fails, the media region retains its reserved dimensions and displays the built-in CSS gradient, while password sign-in remains usable.

## Future administrator configuration

This task only provides an in-page, non-persistent switch among trusted built-ins. Task 10 will publish versioned branding APIs and validated uploads; Task 11 will add administrator controls. Uploaded assets must go through server-side signature decoding, size and pixel limits, metadata removal, managed storage, history reference checks, and atomic publication. The login page must never accept arbitrary remote image URLs or persist authentication secrets with brand preferences.
