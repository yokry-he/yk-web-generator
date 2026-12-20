<script setup lang="ts">
import { inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { NButton, NConfigProvider, NInput, type GlobalThemeOverrides } from 'naive-ui'
import { IconCheckCircle, IconInfoCircle } from '@arco-design/web-vue/es/icon'
import type { FormConfig } from './model'
import { liveSite, prepareFormSession, request, retryKey, VisitorError } from './visitor'
import FormRecords from './FormRecords.vue'

const props = defineProps<{ config: FormConfig; preview: boolean; formId?: string }>()
const live = inject(liveSite, null)
const pending = ref(false)
const failure = ref('')
const key = retryKey()
let controller: AbortController | undefined
onBeforeUnmount(() => controller?.abort())
const emit = defineEmits<{ success: [] }>()
// 同一文档可能同时挂载多个独立预览，DOM 标识不能依赖应用内的计数器。
const id = 'sample-form-' + crypto.randomUUID()
const form = ref<HTMLFormElement>()
const notice = ref<HTMLElement>()
const errors = ref<string[]>([])
const submitted = ref(false)
const history = ref<InstanceType<typeof FormRecords>>()

const theme: GlobalThemeOverrides = {
  common: {
    primaryColor: '#335cec',
    primaryColorHover: '#254bd1',
    primaryColorPressed: '#203fae',
    primaryColorSuppl: '#254bd1',
    placeholderColor: '#687488',
    borderColor: '#a5afbf',
    borderRadius: '6px',
    fontFamily: 'inherit',
    heightLarge: '44px',
  },
  Button: { fontWeight: 600 },
}

function reset() {
  controller?.abort()
  failure.value = ''
  pending.value = false
  key()
  submitted.value = false
  errors.value = []
}
watch([() => props.preview, () => props.formId], reset)

function control(index: number) {
  return form.value?.elements.namedItem(id + '-' + index) as HTMLInputElement | HTMLTextAreaElement | null
}

function validate() {
  if (!props.preview || submitted.value) return
  errors.value = props.config.fields.map((field, index) => {
    const input = control(index)
    if (!input?.value.trim()) return field.required ? '此项为必填项' : ''
    if (field.kind === 'email' && input.validity.typeMismatch) return '请输入有效的邮箱地址'
    return ''
  })
}

async function submit() {
  if (!props.preview || submitted.value || pending.value) return
  validate()
  const first = errors.value.findIndex(Boolean)
  if (first !== -1) {
    await nextTick()
    control(first)?.focus()
    return
  }
  const fields = Object.fromEntries(
    props.config.fields.map((field, i) => [field.id, control(i)?.value.trim() ?? '']),
  )
  if (live) {
    const body = { formId: props.formId, fields }
    const active = (controller = new AbortController())
    pending.value = true
    failure.value = ''
    try {
      if (props.config.records?.access === 'owner') {
        await prepareFormSession()
        if (active.signal.aborted) return
      }
      await request('forms', active.signal, body, key(body))
      if (active.signal.aborted) return
      key()
    } catch (error) {
      if (active.signal.aborted) return
      const index =
        error instanceof VisitorError ? props.config.fields.findIndex((f) => f.id === error.fieldId) : -1
      if (index >= 0 && error instanceof VisitorError) {
        errors.value[index] = error.message
        await nextTick()
        control(index)?.focus()
      } else {
        failure.value = error instanceof VisitorError ? error.message : '暂未收到提交结果，请保持内容不变并重试。'
      }
      return
    } finally {
      if (!active.signal.aborted) pending.value = false
    }
  }
  history.value?.submitted(fields)
  submitted.value = true
  await nextTick()
  // 先完成结果区的焦点交接，后续流程可能收起表单、定位到别处或直接切页。
  if (!props.preview || !submitted.value || !notice.value) return
  notice.value.focus()
  emit('success')
}

async function restart() {
  reset()
  await nextTick()
  control(0)?.focus()
}
</script>

<template>
  <!-- 作品与工作台的主题及覆盖项隔离，切换工作台外观不影响预览。 -->
  <NConfigProvider abstract :theme="null" :theme-overrides="null">
    <NConfigProvider abstract :theme-overrides="theme">
      <div class="form-block">
        <div class="form-block-content">
          <p v-if="!live" :id="id + '-sample'" class="form-block-sample">
            <IconInfoCircle class="form-block-icon" aria-hidden="true" />
            样例模式：内容仅保存在内存中，不会发送。退出预览后清空。
          </p>
          <div v-if="submitted" class="form-block-result">
            <div
              ref="notice"
              class="form-block-notice"
              role="status"
              tabindex="-1"
              :aria-describedby="live ? undefined : id + '-sample'"
            >
              <IconCheckCircle class="form-block-icon" aria-hidden="true" />
              <span class="form-block-message">{{ config.success }}</span>
            </div>
            <NButton class="form-block-retry" type="primary" secondary @click="restart">再次填写</NButton>
          </div>

          <!-- 输入不进入设计文档；仅打开本人记录的预览在组件内暂存样例。 -->
          <form
            v-else
            :key="preview ? 'preview' : 'design'"
            ref="form"
            class="form-block-fields"
            autocomplete="off"
            :aria-label="live ? '访客表单' : '样例表单'"
            :aria-describedby="live ? undefined : id + '-sample'"
            :aria-busy="pending"
            novalidate
            @submit.prevent.stop="submit"
          >
            <div
              v-for="(field, index) in config.fields"
              :key="field.id"
              class="form-block-field"
              :class="{ 'form-block-wide': field.kind === 'textarea' }"
            >
              <label class="form-block-label" :for="id + '-' + index">
                {{ field.label
                }}<span v-if="field.required" aria-hidden="true" class="form-block-required"> *</span>
              </label>
              <NInput
                :readonly="pending"
                :maxlength="
                  !live ? undefined : field.kind === 'textarea' ? 2000 : field.kind === 'email' ? 254 : 500
                "
                size="large"
                :type="field.kind === 'textarea' ? 'textarea' : 'text'"
                :rows="4"
                :placeholder="field.kind === 'email' ? 'name@example.com' : '请输入'"
                :status="errors[index] ? 'error' : undefined"
                :input-props="{
                  id: id + '-' + index,
                  ...(field.kind === 'email' ? { type: 'email' } : {}),
                  autocomplete: 'off',
                  required: field.required,
                  'aria-invalid': !!errors[index],
                  'aria-describedby': errors[index] ? id + '-error-' + index : undefined,
                }"
                @update:value="errors.length && validate()"
              />
              <span v-if="errors[index]" :id="id + '-error-' + index" class="form-block-error" role="alert">{{
                errors[index]
              }}</span>
            </div>
            <div class="form-block-actions">
              <p v-if="failure" role="alert" class="form-block-error">{{ failure }}</p>
              <NButton :loading="pending" class="form-block-submit" size="large" type="primary" attr-type="submit">
                <span class="form-block-message">{{ config.submit }}</span>
              </NButton>
            </div>
          </form>
          <FormRecords
            v-if="config.records?.access === 'owner'"
            :key="JSON.stringify([formId, preview])"
            ref="history"
            :form-id="formId"
            :config="config"
            :preview="preview"
          />
        </div>
      </div>
    </NConfigProvider>
  </NConfigProvider>
</template>

<style scoped>
.form-block {
  all: initial;
  display: block;
  container: sample-form / inline-size;
  color-scheme: light;
  background: #fff;
  color: #171e2d;
  font:
    400 14px/1.55 Inter,
    -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    'PingFang SC',
    'Microsoft YaHei',
    sans-serif;
  letter-spacing: 0;
  overflow-wrap: anywhere;
}

.form-block-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  box-sizing: border-box;
  max-width: 720px;
  margin-inline: auto;
  padding: 16px 12px;
}

.form-block-sample,
.form-block-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  color: #536177;
  font-size: 13px;
}

.form-block-icon {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 2px;
}

.form-block-fields,
.form-block-result {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 16px 20px;
  margin: 0;
}

.form-block-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  flex: 1 1 100%;
  min-width: 0;
  gap: 6px;
}

.form-block-label {
  font-weight: 600;
}

.form-block-required,
.form-block-error {
  color: #b12b34;
}

.form-block-error {
  font-size: 13px;
}

.form-block-actions {
  width: 100%;
  min-width: 0;
}

.form-block-submit {
  width: 100%;
  height: auto;
  min-height: 44px;
  padding: 10px 16px;
}

.form-block-message {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.5;
}

.form-block-notice {
  width: 100%;
  box-sizing: border-box;
  padding: 12px;
  border-radius: 6px;
  background: #edf8f3;
  color: #176346;
  font-size: 14px;
}

.form-block-notice:focus-visible,
.form-block-submit:focus-visible,
.form-block-retry:focus-visible {
  outline: 2px solid #254bd1;
  outline-offset: 2px;
}

@container sample-form (min-width: 520px) {
  .form-block-content {
    gap: 20px;
    padding: 24px;
  }

  .form-block-field:not(.form-block-wide) {
    flex-basis: calc(50% - 10px);
  }

  .form-block-submit {
    width: auto;
    min-width: 136px;
    max-width: 100%;
  }
}
</style>
