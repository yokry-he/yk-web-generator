<script setup lang="ts">
import CapabilitySection from '../components/CapabilitySection.vue'
import FaqSection from '../components/FaqSection.vue'
import FooterScene from '../components/FooterScene.vue'
import HeroCarousel from '../components/HeroCarousel.vue'
import ProofBand from '../components/ProofBand.vue'
import SectionNav from '../components/SectionNav.vue'
import TemplateTypesSection from '../components/TemplateTypesSection.vue'
import WorkflowSection from '../components/WorkflowSection.vue'
import { useScrollScenes } from '../composables/useScrollScenes.ts'
import {
  capabilities,
  faqs,
  footerStats,
  footerTags,
  heroSlides,
  proofPoints,
  sectionNavItems,
  steps,
  templateTypes,
} from '../data/siteContent.ts'

useScrollScenes()
</script>

<template>
  <SectionNav :items="sectionNavItems" />
  <HeroCarousel :slides="heroSlides" />
  <CapabilitySection :items="capabilities" />
  <WorkflowSection :steps="steps" />
  <TemplateTypesSection :types="templateTypes" />
  <ProofBand :points="proofPoints" />
  <FaqSection :faqs="faqs" />
  <FooterScene :stats="footerStats" :tags="footerTags" />
</template>
