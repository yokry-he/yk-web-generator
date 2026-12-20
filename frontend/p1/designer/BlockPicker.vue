<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NRadioButton, NRadioGroup } from 'naive-ui'
import {
  IconBarChart, IconCalendar, IconImage, IconPlus, IconQuestionCircle, IconSchedule, IconTags,
} from '@arco-design/web-vue/es/icon'
import { blockCategories, blockOptions, type BlockKind } from './presets'

defineProps<{ image: string }>()
defineEmits<{ block: [kind: BlockKind]; blank: [] }>()
const category = ref(blockCategories[0])
const options = computed(() => blockOptions.filter((item) => item.category === category.value))
const icons: Partial<Record<BlockKind, typeof IconImage>> = {
  gallery: IconImage, event: IconSchedule, report: IconBarChart,
  pricing: IconTags, booking: IconCalendar, help: IconQuestionCircle,
}
</script>

<template>
  <div class="block-picker">
    <NRadioGroup v-model:value="category" size="small" aria-label="区块场景">
      <NRadioButton v-for="item in blockCategories" :key="item" :value="item">{{ item }}</NRadioButton>
    </NRadioGroup>
    <div class="block-choice-list">
      <NButton
        v-for="{ kind, title } in options"
        :key="kind"
        quaternary
        class="block-choice"
        :aria-label="title"
        @click="$emit('block', kind)"
      >
        <span class="block-choice-body">
          <span class="block-sketch" :class="'sketch-' + kind" aria-hidden="true">
            <img v-if="kind === 'hero'" :src="image" draggable="false" class="sketch-picture" alt="" />
            <component v-if="icons[kind]" :is="icons[kind]" class="sketch-symbol" />
            <template v-else><i v-for="i in 3" :key="i" class="sketch-part"></i></template>
          </span>
          <span class="block-caption">{{ title }}<IconPlus aria-hidden="true" /></span>
        </span>
      </NButton>
    </div>
    <NButton dashed @click="$emit('blank')"
      ><template #icon><IconPlus /></template>添加第一个容器</NButton
    >
  </div>
</template>
<style scoped>
.block-picker {
  /* 手机上正编辑桌面稿时，画布仍宽 600px，空白页入口应留在可见工作区内。 */
  position: sticky;
  left: 12px;
  box-sizing: border-box;
  width: min(100%, calc(100dvw - 24px));
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  padding: 24px 16px;
  gap: 24px;
  container-type: inline-size;
}
.block-choice-list {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
}
.block-choice.n-button {
  width: 168px;
  height: 140px;
  padding: 0;
  border-radius: 8px;
}
.block-choice-body {
  display: grid;
  gap: 10px;
  width: 148px;
}
.block-sketch {
  height: 89px;
  border-radius: 5px;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 10px;
  background: #f6f8fb;
  position: relative;
  box-shadow: inset 0 0 0 1px #2637531a;
}
.block-caption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  color: var(--body);
}
.sketch-symbol {
  margin: auto;
  color: #3059ae;
  font-size: 36px;
}
.sketch-gallery, .sketch-booking {
  background: #e7f2ed;
}
.sketch-gallery .sketch-symbol, .sketch-booking .sketch-symbol {
  color: #326650;
}
.sketch-pricing, .sketch-event {
  background: #fcf2e5;
}
.sketch-pricing .sketch-symbol, .sketch-event .sketch-symbol {
  color: #845023;
}
.block-choice:is(:focus-visible, :hover) .block-caption {
  color: var(--accent);
}
.sketch-hero {
  background: #0e221c;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
}
.sketch-picture {
  width: 100%;
  height: 100%;
  position: absolute;
  inset: 0;
  object-fit: cover;
  opacity: 0.58;
}
.sketch-hero .sketch-part {
  position: relative;
  width: 57%;
  height: 6px;
  background: #fff;
  border-radius: 1px;
}
.sketch-hero .sketch-part:nth-of-type(2) {
  width: 72%;
  height: 2px;
  opacity: 0.8;
}
.sketch-hero .sketch-part:last-child {
  width: 20%;
  height: 9px;
  border-radius: 2px;
  margin-top: 4px;
}
.sketch-features .sketch-part {
  flex: 1;
  height: 76%;
  background: #dcefe2;
  color: #3f705b;
  border-radius: 3px;
  padding: 9px 5px;
}
.sketch-features .sketch-part:nth-child(2) {
  background: #fae5d3;
  color: #a66432;
}
.sketch-features .sketch-part:last-child {
  background: #dce8fa;
  color: #446794;
}
.sketch-features .sketch-part::before,
.sketch-contact .sketch-part:first-child::before {
  content: '';
  display: block;
  height: 4px;
  width: 76%;
  background: currentColor;
  border-radius: 1px;
  box-shadow:
    0 11px 0 -1px currentColor,
    0 17px 0 -1px currentColor;
}
.sketch-contact {
  background: #e7f2ed;
  gap: 8px;
}
.sketch-contact .sketch-part:first-child {
  align-self: flex-start;
  flex: 1;
  margin-top: 10px;
  color: #416256;
}
.sketch-contact .sketch-part:nth-child(2) {
  width: 54%;
  height: 100%;
  border-radius: 3px;
  background: #fff;
  padding: 10px 7px;
  box-shadow: 0 2px 4px #34483c14;
}
.sketch-contact .sketch-part:nth-child(2)::before {
  content: '';
  display: block;
  height: 7px;
  background: #e8ecf3;
  box-shadow:
    0 12px #e8ecf3,
    0 24px #e8ecf3,
    0 41px #335cec;
}
.sketch-contact .sketch-part:last-child {
  display: none;
}
@container (max-width: 526px) {
  .block-choice-list {
    flex-direction: column;
    gap: 4px;
  }
  .block-choice.n-button {
    height: 86px;
    width: min(230px, 100cqi);
  }
  .block-choice-body {
    grid-template-columns: 100px 1fr;
    width: min(210px, 96cqi);
    align-items: center;
  }
  .block-sketch {
    zoom: 0.675;
    width: 148px;
  }
}
@media (max-width: 600px) {
  .block-picker {
    gap: 14px;
    padding-block: 16px;
  }
}
</style>
