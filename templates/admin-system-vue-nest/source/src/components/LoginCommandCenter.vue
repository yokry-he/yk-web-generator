<script setup lang="ts">
const modules = [
  { label: "权限", value: "128", tone: "sky", x: 50, y: 8 },
  { label: "组织", value: "101", tone: "mint", x: 86, y: 56 },
  { label: "角色", value: "RBAC", tone: "rose", x: 50, y: 92 },
  { label: "设置", value: "SLA", tone: "gold", x: 14, y: 56 },
];

const metrics = [
  { label: "JWT", value: "会话" },
  { label: "RBAC", value: "权限" },
  { label: "MySQL", value: "数据" },
];
</script>

<template>
  <section class="login-command-center" aria-label="运营指挥舱">
    <div class="login-command-center__halo" />
    <div class="login-command-center__viewport">
      <svg class="login-command-center__links" viewBox="0 0 100 100" role="presentation">
        <path class="login-command-center__link" d="M50 50 C50 28 50 28 50 8" />
        <path class="login-command-center__link" d="M50 50 C70 50 70 50 86 56" />
        <path class="login-command-center__link" d="M50 50 C50 70 50 70 50 92" />
        <path class="login-command-center__link" d="M50 50 C30 50 30 50 14 56" />
      </svg>

      <div class="login-command-center__core">
        <span class="login-command-center__core-ring" />
        <span class="login-command-center__core-ring login-command-center__core-ring--inner" />
        <strong>Admin Bloom</strong>
        <small>Command Core</small>
      </div>

      <div
        v-for="module in modules"
        :key="module.label"
        class="login-command-center__node"
        :class="`login-command-center__node--${module.tone}`"
        :style="{ '--node-x': `${module.x}%`, '--node-y': `${module.y}%` }"
      >
        <span class="login-command-center__node-label">{{ module.label }}</span>
        <strong>{{ module.value }}</strong>
      </div>
    </div>

    <div class="login-command-center__dock" aria-label="后台技术栈">
      <span
        v-for="metric in metrics"
        :key="metric.label"
        class="login-command-center__metric"
      >
        <strong>{{ metric.label }}</strong>
        <small>{{ metric.value }}</small>
      </span>
    </div>
  </section>
</template>

<style scoped>
.login-command-center {
  position: relative;
  grid-column: 1 / 2;
  align-self: center;
  justify-self: center;
  width: min(100%, 560px);
  min-height: 540px;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  place-items: center;
  padding: 24px;
  z-index: 1;
  pointer-events: none;
}

.login-command-center__halo {
  position: absolute;
  inset: 15% 8% 8% 8%;
  border: 1px solid color-mix(in srgb, var(--mint) 18%, transparent);
  border-radius: 999px;
  background:
    radial-gradient(circle at 50% 42%, rgba(255, 255, 255, 0.6), transparent 34%),
    radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--mint) 14%, transparent), transparent 62%);
  box-shadow: inset 0 0 80px rgba(255, 255, 255, 0.28);
  transform: rotateX(64deg) rotateZ(-8deg);
  transform-origin: 50% 52%;
  animation: login-command-halo 16s ease-in-out infinite alternate;
}

.login-command-center__viewport {
  position: relative;
  width: min(100%, 470px);
  aspect-ratio: 1;
  transform-style: preserve-3d;
  transform: rotateX(54deg) rotateZ(-18deg);
  animation: login-command-float 9s ease-in-out infinite;
}

.login-command-center__links {
  position: absolute;
  inset: 0;
  overflow: visible;
  transform: translateZ(8px);
}

.login-command-center__link {
  fill: none;
  stroke: color-mix(in srgb, var(--mint) 42%, var(--sky));
  stroke-dasharray: 4 7;
  stroke-linecap: round;
  stroke-width: 0.65;
  opacity: 0.64;
  animation: login-command-link-flow 5s linear infinite;
}

.login-command-center__core,
.login-command-center__node,
.login-command-center__metric {
  border: 1px solid rgba(255, 255, 255, 0.64);
  background: linear-gradient(145deg, rgba(255, 255, 255, 0.72), rgba(255, 255, 255, 0.28));
  box-shadow:
    0 24px 60px rgba(43, 109, 91, 0.12),
    inset 0 1px 0 rgba(255, 255, 255, 0.76);
  backdrop-filter: blur(14px) saturate(1.12);
  -webkit-backdrop-filter: blur(14px) saturate(1.12);
}

.login-command-center__core {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 142px;
  height: 142px;
  display: grid;
  place-items: center;
  align-content: center;
  gap: 6px;
  border-radius: 34px;
  color: #18372d;
  text-align: center;
  transform: translate(-50%, -50%) translateZ(46px) rotateZ(18deg) rotateX(-54deg);
}

.login-command-center__core strong {
  font-size: 18px;
  line-height: 1.2;
}

.login-command-center__core small {
  color: var(--muted);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.login-command-center__core-ring {
  position: absolute;
  inset: -18px;
  border: 1px solid color-mix(in srgb, var(--mint) 34%, transparent);
  border-radius: 42px;
  animation: login-command-core-pulse 3.8s ease-in-out infinite;
}

.login-command-center__core-ring--inner {
  inset: 16px;
  border-color: color-mix(in srgb, var(--sky) 34%, transparent);
  animation-delay: -1.2s;
}

.login-command-center__node {
  position: absolute;
  top: var(--node-y);
  left: var(--node-x);
  min-width: 116px;
  display: grid;
  gap: 4px;
  padding: 12px 14px;
  border-radius: 22px;
  color: #20362f;
  transform: translate(-50%, -50%) translateZ(74px) rotateZ(18deg) rotateX(-54deg);
  animation: login-command-node-breathe 4.8s ease-in-out infinite;
}

.login-command-center__node--sky {
  animation-delay: -0.8s;
}

.login-command-center__node--rose {
  animation-delay: -1.6s;
}

.login-command-center__node--gold {
  animation-delay: -2.4s;
}

.login-command-center__node--mint {
  border-color: color-mix(in srgb, var(--mint) 38%, rgba(255, 255, 255, 0.64));
}

.login-command-center__node--sky {
  border-color: color-mix(in srgb, var(--sky) 38%, rgba(255, 255, 255, 0.64));
}

.login-command-center__node--rose {
  border-color: rgba(255, 180, 205, 0.52);
}

.login-command-center__node--gold {
  border-color: rgba(255, 215, 126, 0.58);
}

.login-command-center__node-label,
.login-command-center__metric small {
  color: var(--muted);
  font-size: 11px;
  font-weight: 800;
}

.login-command-center__node strong {
  font-size: 20px;
  line-height: 1.1;
}

.login-command-center__dock {
  position: relative;
  width: min(100%, 440px);
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  transform: translateY(-22px);
}

.login-command-center__metric {
  display: grid;
  gap: 4px;
  padding: 14px 16px;
  border-radius: 18px;
}

.login-command-center__metric strong {
  color: #1c382f;
  font-size: 18px;
  line-height: 1.2;
}

@keyframes login-command-float {
  0%,
  100% {
    transform: rotateX(54deg) rotateZ(-18deg) translate3d(0, 0, 0);
  }

  50% {
    transform: rotateX(54deg) rotateZ(-18deg) translate3d(0, -10px, 0);
  }
}

@keyframes login-command-halo {
  100% {
    transform: rotateX(64deg) rotateZ(4deg);
  }
}

@keyframes login-command-link-flow {
  to {
    stroke-dashoffset: -44;
  }
}

@keyframes login-command-core-pulse {
  50% {
    opacity: 0.48;
    transform: scale(1.05);
  }
}

@keyframes login-command-node-breathe {
  50% {
    transform: translate(-50%, -50%) translateZ(88px) rotateZ(18deg) rotateX(-54deg);
  }
}

@media (max-width: 960px) {
  .login-command-center {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .login-command-center__halo,
  .login-command-center__viewport,
  .login-command-center__link,
  .login-command-center__core-ring,
  .login-command-center__node {
    animation: none;
  }
}
</style>
