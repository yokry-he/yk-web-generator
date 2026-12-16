<script setup lang="ts">
import type { Profile } from '../types'

defineProps<{
  profile: Profile
}>()
</script>

<template>
  <section id="contact" class="contact-section" aria-labelledby="contact-title">
    <p class="section-kicker">Contact</p>
    <h2 id="contact-title">联系我</h2>
    <p>{{ profile.availability }}</p>
    <div class="contact-actions">
      <a class="button primary" :href="`mailto:${profile.email}`">{{ profile.email }}</a>
      <a
        v-for="link in profile.socials"
        :key="link.label"
        class="button secondary"
        :href="link.href"
        target="_blank"
        rel="noreferrer"
      >
        {{ link.label }}
      </a>
    </div>
  </section>
</template>
