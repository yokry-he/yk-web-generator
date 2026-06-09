<script setup lang="ts">
import AboutSection from '../components/AboutSection.vue'
import ContactSection from '../components/ContactSection.vue'
import HeroSection from '../components/HeroSection.vue'
import ProjectGrid from '../components/ProjectGrid.vue'
import StackSection from '../components/StackSection.vue'
import TemplateSection from '../components/TemplateSection.vue'
import TimelineSection from '../components/TimelineSection.vue'
import WritingSection from '../components/WritingSection.vue'
import { profile, projects, snapshot, stack, templateNotes, timeline, writings } from '../data/profileContent'
</script>

<template>
  <HeroSection :profile="profile" :snapshot="snapshot" />
  <AboutSection />
  <ProjectGrid :projects="projects" />
  <WritingSection :writings="writings" />
  <StackSection :stack="stack" />
  <TimelineSection :timeline="timeline" />
  <TemplateSection :notes="templateNotes" />
  <ContactSection :profile="profile" />
</template>
