<script setup lang="ts">
import { ago, projectLink, type Project } from '../studio'
import ProjectActions from '../ProjectActions.vue'
import { useProjectKind } from './useProjectKind'
import ProjectCard from './ProjectCard.vue'

defineProps<{
  project: Project
  recent?: boolean
}>()
const kindLabel = useProjectKind()
const emit = defineEmits<{ action: [key: string, project: Project] }>()
</script>

<template>
  <ProjectCard
    :name="project.name"
    :cover="project.cover"
    :to="projectLink(project.id)"
    :link-label="recent ? $t('open') + ' · ' + project.name : project.name"
    :subtitle="kindLabel(project.kind) + '　·　' + ago(recent ? project.lastOpen : project.updated)"
  >
    <template #actions>
      <ProjectActions :project="project" minimal @action="(key, item) => emit('action', key, item)" />
    </template>
  </ProjectCard>
</template>
