<script setup lang="ts">
import {
  IconArrowRight,
  IconBarChart,
  IconApps,
  IconUser,
  IconSettings,
  IconHistory,
  IconLayers,
  IconRobot,
} from '@arco-design/web-vue/es/icon'
import type { Cover } from './studio'
import Mark from './Mark.vue'
defineProps<{ cover: Cover; name: string }>()
const tasks = [
  ['待处理', '梳理用户反馈', '制定发布计划'],
  ['进行中', '重设计首页', '更新组件库'],
  ['已完成', '确定项目目标', '团队周会'],
]
</script>

<template>
  <div class="cover" :class="'cover-' + cover" aria-hidden="true">
    <div v-if="cover === 'cafe'" class="mini-site">
      <strong class="cafe-brand">MORI</strong>
      <div class="mini-nav">Menu　　　 Our story　　　 Visit us</div>
      <div class="cafe-title">Mori Coffee</div>
      <span class="mini-cta">Book a table　↗</span>
    </div>
    <div v-else-if="cover === 'form'" class="mini-site">
      <strong class="form-brand">Forma®</strong>
      <div class="mini-nav">Furniture　　　 About　　　 Cart (0)</div>
      <div class="form-title">Less, but<br />better.</div>
      <span class="mini-cta">Explore collection　<IconArrowRight class="micro" /></span>
    </div>
    <div v-else-if="cover === 'pulse'" class="pulse">
      <div class="micro-rail">
        <IconBarChart class="micro-logo" /><IconApps class="micro-item" /><IconHistory
          class="micro-item"
        /><IconUser class="micro-item" /><IconSettings class="micro-item" />
      </div>
      <div class="report">
        <div class="report-header">Overview <span class="date">Last 30 days　⌄</span></div>
        <div class="metrics">
          <div
            v-for="row in [
              ['Total revenue', '$48,290', '+18%'],
              ['Active users', '8,462', '+12%'],
              ['Conversion', '6.84%', '+9%'],
            ]"
            :key="row[0]"
            class="metric"
          >
            {{ row[0] }}
            <div class="figure">
              {{ row[1] }} <span class="change">{{ row[2] }}</span>
            </div>
          </div>
        </div>
        <div class="plots">
          <div class="trend">
            <b>Revenue trends</b>
            <svg viewBox="0 0 240 78" width="100%" fill="none">
              <path d="M1 15H239M1 37H239M1 59H239" stroke="#e9e8f6" />
              <path
                d="M1 59 Q12 50 24 55 T47 45 T68 37 T94 28 T119 36 T145 28 T170 18 T194 20 T217 13 L239 2 V76 H1Z"
                fill="#edeaff"
              />
              <path
                d="M1 59 Q12 50 24 55 T47 45 T68 37 T94 28 T119 36 T145 28 T170 18 T194 20 T217 13 L239 2"
                stroke="#7353f2"
                stroke-width="2.8"
              />
              <path
                d="M1 68 Q16 62 29 65 T55 58 T84 55 T108 47 T135 49 T161 44 T189 34 T212 29 T239 28"
                stroke="#45bad6"
                stroke-width="2"
              />
            </svg>
          </div>
          <div class="traffic">
            <b>Traffic sources</b>
            <div class="ring" />
            <div class="legend">Direct　 Social　 Other</div>
          </div>
        </div>
      </div>
    </div>
    <div v-else-if="cover === 'mountain'" class="mountain-title">山野建筑事务所</div>
    <div v-else-if="cover === 'orbit'" class="board">
      <div class="board-head">
        <IconLayers class="board-logo" /> Orbit　 /　项目进度<span class="board-add">＋ 新建任务</span>
      </div>
      <div class="lanes">
        <div v-for="lane in tasks" :key="lane[0]" class="lane">
          <b>{{ lane[0] }}</b>
          <div v-for="task in lane.slice(1)" :key="task" class="task">
            {{ task }}
            <div class="task-info"><span class="task-tag" /> 12 月 16 日</div>
          </div>
        </div>
      </div>
    </div>
    <div v-else-if="cover === 'docs'" class="assistant">
      <div class="docs-nav">知语　 /　知识库助手</div>
      <IconRobot class="bot" />
      <b>有什么想了解的？</b>
      <div class="ask-bar">搜索团队的知识库… <IconArrowRight class="send" /></div>
      <div class="docs-files">产品手册　　　　团队规范　　　　项目文档</div>
    </div>
    <div v-else class="mini-label">
      <Mark :cover="cover" /><span class="truncate">{{ name }}</span>
    </div>
  </div>
</template>

<style scoped>
.cover {
  aspect-ratio: 2;
  position: relative;
  width: 100%;
  overflow: hidden;
  container-type: inline-size;
  background: var(--wash);
}
.cover-cafe,
.cover-form {
  background-image: url('./preview.webp');
  background-size: 100% 201%;
  background-position: top;
}
.cover-form {
  background-position: bottom;
}
.mini-site {
  color: #fff9ed;
  font-family: Arial, sans-serif;
}
.cafe-brand,
.form-brand,
.mini-nav {
  position: absolute;
  top: 9%;
  font-size: 2.4cqw;
  left: 6%;
}
.cafe-brand {
  font-family: Georgia, serif;
  font-size: 2.8cqw;
}
.mini-nav {
  left: auto;
  right: 6%;
  font-size: 1.6cqw;
  font-weight: 600;
  top: 10%;
}
.cover-cafe .mini-nav {
  text-shadow: 0 1px 4px #321c0d;
}
.cafe-title {
  position: absolute;
  top: 37%;
  left: 6%;
  font:
    8.6cqw/1.1 Georgia,
    serif;
}
.mini-cta {
  position: absolute;
  top: 66%;
  left: 6%;
  padding: 1.25cqw 2.6cqw;
  border-radius: 3cqw;
  border: 1px solid #ffffffa3;
  font-size: 1.8cqw;
}
.cover-form .mini-site {
  color: #27271c;
}
.form-brand {
  font-size: 3.4cqw;
}
.form-title {
  position: absolute;
  top: 31%;
  left: 6%;
  font-size: 7.2cqw;
  font-weight: 500;
  line-height: 0.99;
}
.cover-form .mini-cta {
  top: 70%;
  background: #292921;
  color: white;
  border: 0;
}
.micro {
  width: 2cqw;
  height: 2cqw;
}
.pulse {
  display: flex;
  height: 100%;
  background: #efeffb;
  color: #21213c;
  font-family: Arial, sans-serif;
}
.micro-rail {
  width: 10%;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 3.5cqw 0;
  gap: 5cqw;
  background: #fff;
}
.micro-item {
  width: 3cqw;
  height: 3cqw;
  color: #818097;
}
.micro-logo {
  width: 4.5cqw;
  height: 4.5cqw;
  background: #6e50f3;
  color: white;
  border-radius: 1.2cqw;
  padding: 0.6cqw;
}
.report {
  flex: 1;
  padding: 3.4cqw 4.1cqw;
  display: flex;
  flex-direction: column;
  gap: 2.4cqw;
}
.report-header,
.figure {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: bold;
  font-size: 3.3cqw;
}
.date {
  font-size: 1.5cqw;
  background: white;
  padding: 0.8cqw 1.4cqw;
  border-radius: 0.8cqw;
}
.metrics,
.plots {
  display: flex;
  gap: 2cqw;
}
.metric,
.trend,
.traffic {
  flex: 1;
  background: white;
  border-radius: 1.4cqw;
  padding: 1.9cqw 2cqw;
  font-size: 1.9cqw;
}
.metric {
  color: #696983;
}
.figure {
  margin-top: 1.1cqw;
  color: #23233a;
}
.change {
  font-size: 1.6cqw;
  color: #1f9988;
}
.trend {
  flex: 2.1;
  display: flex;
  flex-direction: column;
  gap: 1.5cqw;
}
.ring {
  width: 12cqw;
  height: 12cqw;
  margin: 1.2cqw auto;
  border-radius: 50%;
  background: conic-gradient(#7956ed 50%, #79d3da 50% 76%, #f7b968 76% 89%, #bcb3ff 89%);
  display: grid;
  place-items: center;
}
.ring:after {
  content: '';
  background: white;
  width: 62%;
  height: 62%;
  border-radius: 50%;
}
.legend {
  font-size: 1.55cqw;
  text-align: center;
}
.cover-mountain {
  background: center / cover url('../src/features/studio-v2/runtime/assets/hero.webp');
}
.mountain-title {
  color: white;
  position: absolute;
  bottom: 12%;
  left: 7%;
  font-family: serif;
  font-size: 6cqw;
  text-shadow: 0 2px 12px #16251b;
}
.mini-label {
  display: flex;
  gap: 3cqw;
  padding: 0 8%;
  height: 100%;
  align-items: center;
  justify-content: center;
  font-size: 5cqw;
  font-weight: 700;
  color: var(--ink);
}
.cover-orbit {
  background: #eff4fc;
}
.board {
  color: #172742;
  font-size: 2cqw;
}
.board-head,
.task-info,
.ask-bar {
  display: flex;
  align-items: center;
}
.board-head {
  padding: 2cqw 5cqw;
  background: white;
  font-size: 2.5cqw;
  font-weight: 600;
}
.board-logo,
.bot,
.send {
  background: #4069e6;
  color: white;
  width: 4cqw;
  height: 4cqw;
  border-radius: 1cqw;
  padding: 0.6cqw;
  margin-right: 1.5cqw;
}
.board-add {
  margin-left: auto;
  color: white;
  font-weight: 500;
  padding: 1cqw 2cqw;
  border-radius: 1cqw;
  font-size: 1.8cqw;
  background: #416de9;
}
.lanes {
  display: flex;
  padding: 4cqw;
  gap: 2.6cqw;
}
.lane {
  flex: 1;
  --chip: #b1c0df;
}
.lane:nth-child(2) {
  --chip: #edab7a;
}
.lane:nth-child(3) {
  --chip: #5ac2ad;
}
.task {
  border-radius: 1.2cqw;
  background: white;
  padding: 2cqw;
  margin-top: 2cqw;
}
.task-info {
  margin-top: 2cqw;
  font-size: 1.6cqw;
  color: #586a88;
  justify-content: space-between;
}
.task-tag {
  height: 1.6cqw;
  width: 6cqw;
  border-radius: 0.8cqw;
  background: var(--chip);
}
.cover-docs {
  background: #fcf4fa;
}
.assistant {
  display: flex;
  flex-direction: column;
  align-items: center;
  color: #433046;
  font-size: 4cqw;
}
.docs-nav {
  padding: 3cqw 4cqw;
  font-weight: bold;
  font-size: 2.2cqw;
  align-self: flex-start;
}
.bot {
  margin: 1cqw 0 2cqw;
  color: #a03b73;
  background: #f8d8ec;
  padding: 1.1cqw;
  width: 7cqw;
  height: 7cqw;
  border-radius: 2cqw;
}
.ask-bar {
  margin: 3cqw 0;
  width: 67%;
  padding: 1.75cqw 2cqw;
  background: white;
  justify-content: space-between;
  box-shadow: 0 0.5cqw 3cqw #954a8017;
  border-radius: 2cqw;
  font-size: 2cqw;
  color: #78647a;
}
.send {
  background: #af407a;
  margin: 0;
}
.docs-files {
  font-size: 2cqw;
  color: #935075;
}
.cover-notes {
  background: color-mix(in srgb, #ffd88e 23%, var(--surface));
}
</style>
