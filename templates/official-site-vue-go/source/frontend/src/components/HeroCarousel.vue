<script setup lang="ts">
import { Swiper, SwiperSlide } from 'swiper/vue'
import { A11y, Autoplay, EffectCreative, Keyboard, Pagination } from 'swiper/modules'
import type { HeroSlide } from '../data/siteContent.ts'
import 'swiper/css'
import 'swiper/css/pagination'
import 'swiper/css/effect-creative'

defineProps<{
  slides: HeroSlide[]
}>()

const swiperModules = [A11y, Autoplay, EffectCreative, Keyboard, Pagination]

const getHeadingLevel = (index: number) => (index === 0 ? 'h1' : 'h2')
</script>

<template>
  <section class="hero snap-section" aria-labelledby="hero-title" data-effect="lift">
    <div class="hero-carousel" data-animate>
      <Swiper
        class="hero-swiper"
        :modules="swiperModules"
        :slides-per-view="1"
        :loop="true"
        :speed="1200"
        :keyboard="{ enabled: true }"
        :pagination="{ clickable: true }"
        :autoplay="{ delay: 5200, disableOnInteraction: false, pauseOnMouseEnter: true }"
        :effect="'creative'"
        :creative-effect="{
          limitProgress: 1,
          prev: { translate: ['-10%', 0, -180], rotate: [0, 0, -2], opacity: 0 },
          next: { translate: ['10%', 0, -180], rotate: [0, 0, 2], opacity: 0 }
        }"
        aria-label="首页整体轮播"
      >
        <SwiperSlide v-for="(slide, index) in slides" :key="slide.title">
          <article class="hero-panel" :data-tone="slide.tone">
            <div class="hero-copy">
              <p class="eyebrow">{{ slide.eyebrow }}</p>
              <component :is="getHeadingLevel(index)" :id="index === 0 ? 'hero-title' : undefined">
                {{ slide.title }}
              </component>
              <p class="hero-lede">{{ slide.body }}</p>
              <div class="hero-actions">
                <a class="primary-link" :href="slide.primaryHref">{{ slide.primaryCta }}</a>
                <a class="secondary-link" :href="slide.secondaryHref">{{ slide.secondaryCta }}</a>
              </div>
              <dl class="metrics" aria-label="产品指标">
                <div v-for="metric in slide.metrics" :key="metric.label">
                  <dt>{{ metric.value }}</dt>
                  <dd>{{ metric.label }}</dd>
                </div>
              </dl>
            </div>

            <div class="carousel-card" :data-tone="slide.tone" aria-hidden="true">
              <div class="carousel-copy">
                <p class="eyebrow">{{ slide.visualEyebrow }}</p>
                <h2>{{ slide.visualTitle }}</h2>
                <p>{{ slide.visualBody }}</p>
                <strong>{{ slide.stat }}</strong>
              </div>
              <figure class="product-preview">
                <img src="../assets/product-preview.svg" alt="" />
                <figcaption>模板、主题、变量和质量检查集中管理。</figcaption>
              </figure>
            </div>
          </article>
        </SwiperSlide>
      </Swiper>
    </div>
  </section>
</template>
