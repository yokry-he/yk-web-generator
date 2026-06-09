<script setup lang="ts">
import type { Profile, Snapshot } from '../types'

defineProps<{
  profile: Profile
  snapshot: Snapshot
}>()
</script>

<template>
  <section class="hero-section" aria-labelledby="hero-title">
    <div class="hero-copy">
      <p class="eyebrow">{{ profile.role }} · {{ profile.location }}</p>
      <h1 id="hero-title">{{ profile.headline }}</h1>
      <p class="hero-intro">{{ profile.intro }}</p>
      <div class="hero-actions" aria-label="主要操作">
        <a class="button primary" href="#contact">联系合作</a>
        <RouterLink class="button secondary" to="/projects">查看作品</RouterLink>
      </div>
    </div>

    <aside class="profile-card" aria-label="个人工作台快照">
      <div class="portrait-panel">
        <div class="portrait-grid" aria-hidden="true">
          <span></span>
          <span></span>
          <span></span>
          <span></span>
        </div>
        <div>
          <p class="portrait-name">{{ profile.name }}</p>
          <p class="portrait-role">{{ profile.role }}</p>
        </div>
      </div>

      <dl class="snapshot-list">
        <div>
          <dt>Current focus</dt>
          <dd>{{ snapshot.focus }}</dd>
        </div>
        <div>
          <dt>Shipping</dt>
          <dd>{{ snapshot.shipping }}</dd>
        </div>
        <div>
          <dt>Reading</dt>
          <dd>{{ snapshot.reading }}</dd>
        </div>
      </dl>

      <p class="snapshot-note">{{ snapshot.note }}</p>
    </aside>
  </section>
</template>
