<template>
  <div class="login-bits-background" aria-hidden="true">
    <div class="login-bits-background__scene">
      <span class="login-bits-background__orb login-bits-background__orb--mint" />
      <span class="login-bits-background__orb login-bits-background__orb--sky" />
      <span class="login-bits-background__orb login-bits-background__orb--rose" />
      <span class="login-bits-background__ring" />
      <span class="login-bits-background__ring login-bits-background__ring--inner" />
      <span class="login-bits-background__cube login-bits-background__cube--one" />
      <span class="login-bits-background__cube login-bits-background__cube--two" />
      <span class="login-bits-background__cube login-bits-background__cube--three" />
    </div>
  </div>
</template>

<style scoped>
.login-bits-background {
  position: absolute;
  inset: -10vmax;
  z-index: 0;
  overflow: hidden;
  contain: layout paint;
  pointer-events: none;
  perspective: 1200px;
}

.login-bits-background::before,
.login-bits-background::after {
  position: absolute;
  inset: 0;
  content: "";
}

.login-bits-background::before {
  background:
    radial-gradient(circle at 18% 18%, color-mix(in srgb, var(--mint) 30%, transparent), transparent 27%),
    radial-gradient(circle at 72% 18%, color-mix(in srgb, var(--sky) 26%, transparent), transparent 25%),
    radial-gradient(circle at 48% 82%, rgba(255, 216, 116, 0.22), transparent 30%),
    linear-gradient(112deg, rgba(232, 248, 239, 0.94), rgba(238, 244, 255, 0.72), rgba(255, 236, 240, 0.66));
  background-size: 135% 135%, 128% 128%, 126% 126%, 100% 100%;
  animation: login-bits-mesh 8s ease-in-out infinite alternate;
}

.login-bits-background::after {
  opacity: 0.38;
  background:
    linear-gradient(90deg, rgba(20, 108, 69, 0.06) 1px, transparent 1px),
    linear-gradient(0deg, rgba(77, 132, 176, 0.05) 1px, transparent 1px);
  background-size: 88px 88px;
  animation: login-bits-grid 16s linear infinite;
}

.login-bits-background__scene {
  position: absolute;
  inset: 0;
  overflow: hidden;
  transform-style: preserve-3d;
  animation: login-bits-scene 16s ease-in-out infinite alternate;
  will-change: transform;
}

.login-bits-background__orb,
.login-bits-background__ring,
.login-bits-background__cube {
  position: absolute;
  display: block;
  transform-style: preserve-3d;
  will-change: transform;
}

.login-bits-background__orb {
  border-radius: 999px;
  filter: blur(1px);
  mix-blend-mode: multiply;
}

.login-bits-background__orb--mint {
  top: 9%;
  left: 8%;
  width: 260px;
  height: 260px;
  background: radial-gradient(circle at 32% 28%, rgba(255, 255, 255, 0.68), color-mix(in srgb, var(--mint) 46%, transparent) 42%, transparent 72%);
  animation: login-bits-float-a 7s ease-in-out infinite;
}

.login-bits-background__orb--sky {
  right: 13%;
  bottom: 17%;
  width: 340px;
  height: 340px;
  background: radial-gradient(circle at 34% 32%, rgba(255, 255, 255, 0.72), color-mix(in srgb, var(--sky) 42%, transparent) 44%, transparent 74%);
  animation: login-bits-float-b 8s ease-in-out infinite;
}

.login-bits-background__orb--rose {
  top: 14%;
  right: 2%;
  width: 300px;
  height: 300px;
  background: radial-gradient(circle at 35% 32%, rgba(255, 255, 255, 0.68), rgba(255, 166, 196, 0.28) 44%, transparent 74%);
  animation: login-bits-float-c 9s ease-in-out infinite;
}

.login-bits-background__ring {
  right: 28%;
  top: 24%;
  width: 300px;
  height: 300px;
  border: 1px solid color-mix(in srgb, var(--mint) 34%, transparent);
  border-radius: 50%;
  box-shadow:
    inset 0 0 38px color-mix(in srgb, var(--sky) 16%, transparent),
    0 0 34px color-mix(in srgb, var(--mint) 18%, transparent);
  transform: rotateX(62deg) rotateZ(-18deg);
  animation: login-bits-ring 10s linear infinite;
}

.login-bits-background__ring--inner {
  right: 33%;
  top: 31%;
  width: 180px;
  height: 180px;
  border-color: color-mix(in srgb, var(--sky) 38%, transparent);
  animation-duration: 7s;
  animation-direction: reverse;
}

.login-bits-background__cube {
  width: 84px;
  height: 84px;
  border: 1px solid rgba(255, 255, 255, 0.64);
  border-radius: 24px;
  background: linear-gradient(145deg, rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0.14));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.72),
    0 24px 62px rgba(40, 104, 88, 0.08);
  backdrop-filter: blur(12px) saturate(1.2);
  -webkit-backdrop-filter: blur(12px) saturate(1.2);
}

.login-bits-background__cube--one {
  left: 28%;
  top: 24%;
  transform: rotateX(56deg) rotateZ(18deg) translateZ(70px);
  animation: login-bits-cube-a 6.8s ease-in-out infinite;
}

.login-bits-background__cube--two {
  left: 12%;
  bottom: 17%;
  width: 112px;
  height: 112px;
  transform: rotateX(62deg) rotateZ(-14deg) translateZ(42px);
  animation: login-bits-cube-b 8s ease-in-out infinite;
}

.login-bits-background__cube--three {
  right: 6%;
  top: 12%;
  width: 74px;
  height: 74px;
  transform: rotateX(54deg) rotateZ(34deg) translateZ(80px);
  animation: login-bits-cube-c 7.5s ease-in-out infinite;
}

@keyframes login-bits-mesh {
  0% {
    background-position: 0% 40%, 92% 16%, 40% 82%, 0 0;
  }

  100% {
    background-position: 10% 46%, 78% 24%, 52% 74%, 0 0;
  }
}

@keyframes login-bits-grid {
  0% {
    background-position: 0 0;
  }

  100% {
    background-position: 88px 88px;
  }
}

@keyframes login-bits-scene {
  0% {
    transform: translate3d(-10px, -6px, 0);
  }

  100% {
    transform: translate3d(10px, 6px, 0);
  }
}

@keyframes login-bits-float-a {
  50% {
    transform: translate3d(32px, 20px, 90px) scale(1.08);
  }
}

@keyframes login-bits-float-b {
  50% {
    transform: translate3d(-34px, -28px, 120px) scale(1.05);
  }
}

@keyframes login-bits-float-c {
  50% {
    transform: translate3d(-22px, 26px, 70px) scale(1.06);
  }
}

@keyframes login-bits-ring {
  to {
    transform: rotateX(62deg) rotateZ(342deg);
  }
}

@keyframes login-bits-cube-a {
  50% {
    transform: rotateX(58deg) rotateZ(38deg) translate3d(16px, -20px, 90px);
  }
}

@keyframes login-bits-cube-b {
  50% {
    transform: rotateX(60deg) rotateZ(-34deg) translate3d(24px, 18px, 72px);
  }
}

@keyframes login-bits-cube-c {
  50% {
    transform: rotateX(56deg) rotateZ(12deg) translate3d(-18px, 22px, 96px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .login-bits-background::before,
  .login-bits-background::after,
  .login-bits-background__scene,
  .login-bits-background__orb,
  .login-bits-background__ring,
  .login-bits-background__cube {
    animation: none;
  }
}
</style>
