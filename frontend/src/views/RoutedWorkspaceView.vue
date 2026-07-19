<script setup lang="ts">
import { defineAsyncComponent } from "vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const DeploymentView = defineAsyncComponent(() => import("./DeploymentView.vue"));
const GeneratorView = defineAsyncComponent(() => import("./GeneratorView.vue"));
const PresetsView = defineAsyncComponent(() => import("./PresetsView.vue"));
const ProjectsView = defineAsyncComponent(() => import("./ProjectsView.vue"));
const RunsView = defineAsyncComponent(() => import("./RunsView.vue"));
const SettingsView = defineAsyncComponent(() => import("./SettingsView.vue"));
const TemplatesView = defineAsyncComponent(() => import("./TemplatesView.vue"));
const ThemesView = defineAsyncComponent(() => import("./ThemesView.vue"));

const { activeView } = useWorkspaceContext();
</script>

<template>
  <GeneratorView v-if="activeView === 'generator'" />
  <ProjectsView v-else-if="activeView === 'projects'" />
  <TemplatesView v-else-if="activeView === 'templates'" />
  <ThemesView v-else-if="activeView === 'themes'" />
  <PresetsView v-else-if="activeView === 'presets'" />
  <DeploymentView v-else-if="activeView === 'deployment'" />
  <RunsView v-else-if="activeView === 'runs'" />
  <SettingsView v-else />
</template>
