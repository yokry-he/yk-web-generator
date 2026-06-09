<script setup lang="ts">
import SectionHeading from './SectionHeading.vue'
import type { WorkflowStep } from '../data/siteContent.ts'

defineProps<{
  steps: WorkflowStep[]
}>()
</script>

<template>
  <section id="workflow" class="section-block workflow snap-section" aria-labelledby="workflow-title" data-effect="stack">
    <SectionHeading eyebrow="生成流程" title="从模板包到项目源码" title-id="workflow-title" />
    <ol class="timeline">
      <li v-for="(step, index) in steps" :key="step.label" class="glass-card" data-animate>
        <div class="step-visual" :data-visual="step.visual" aria-hidden="true">
          <span></span>
          <span></span>
          <span></span>
        </div>
        <span>{{ String(index + 1).padStart(2, '0') }}</span>
        <strong>{{ step.label }}</strong>
        <p>{{ step.description }}</p>
      </li>
    </ol>
  </section>
</template>
