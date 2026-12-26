<script lang="ts">
// 同一 invalid_field 可能对应多条提示。只翻译已知文案，保留服务端的其他消息和原始校验状态。
const errorTranslations = new Map<string, [string, string]>([
  ['此项为必填项', ['此項為必填項', 'This field is required.']],
  ['请输入有效的邮箱地址', ['請輸入有效的電子郵件地址', 'Enter a valid email address.']],
  ['此项为必填项。', ['此項為必填項。', 'This field is required.']],
  ['请输入有效的邮箱地址。', ['請輸入有效的電子郵件地址。', 'Enter a valid email address.']],
  ['请输入不超过 500 字的单行文本。', ['請輸入不超過 500 字的單行文字。', 'Enter a single line of up to 500 characters.']],
  ['请输入不超过 2000 字的文本。', ['請輸入不超過 2000 字的文字。', 'Enter up to 2,000 characters.']],
  ['缺少表单字段，请刷新页面。', ['缺少表單欄位，請重新整理頁面。', 'A form field is missing. Refresh the page.']],
  ['表单不存在，请刷新页面。', ['表單不存在，請重新整理頁面。', 'Form not found. Refresh the page.']],
  ['表单包含多余字段，请刷新页面。', ['表單包含多餘欄位，請重新整理頁面。', 'The form has extra fields. Refresh the page.']],
  ['请启用 Cookie 后重新提交。', ['請啟用 Cookie 後重新送出。', 'Enable cookies and submit again.']],
  ['提交内容过大。', ['提交內容過大。', 'The submission is too large.']],
  ['请求来源不允许。', ['不允許此請求來源。', 'This request origin is not allowed.']],
  ['请求方法不允许。', ['不允許此請求方法。', 'This request method is not allowed.']],
  ['请使用 JSON 提交。', ['請使用 JSON 提交。', 'Submit the form as JSON.']],
  ['请求格式错误，请检查提交内容。', ['請求格式錯誤，請檢查提交內容。', 'Invalid request format. Check your submission.']],
  ['请求标识缺失或无效，请重新提交。', ['請求識別碼缺失或無效，請重新送出。', 'Missing or invalid request ID. Submit again.']],
  [
    '本次请求标识已用于其他内容，请重新提交。',
    ['此請求識別碼已用於其他內容，請重新送出。', 'This request ID was used for other content. Submit again.'],
  ],
  [
    '表单已更新，请先保留填写内容，刷新后核对再提交。',
    [
      '表單已更新，請先保留填寫內容，重新整理後核對再送出。',
      'The form has changed. Save your entries, refresh, then review and submit again.',
    ],
  ],
  [
    '暂未收到提交结果，请保持内容不变并重试。',
    ['暫未收到提交結果，請保持內容不變並重試。', 'No response yet. Try again without changing your entries.'],
  ],
])
</script>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { NButton, NConfigProvider, NInput, type GlobalThemeOverrides } from 'naive-ui'
import { IconCheckCircle, IconInfoCircle } from '@arco-design/web-vue/es/icon'
import type { FormConfig } from './model'
import { projectControls, projectSurfaceKey } from './designSystem'
import { useSiteLocale } from './presentation'
import { liveSite, prepareFormSession, request, retryKey, VisitorError } from './visitor'
import FormRecords from './FormRecords.vue'

const props = defineProps<{ config: FormConfig; preview: boolean; formId?: string }>()
const { locale, t } = useSiteLocale()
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

// 仅给当前表单的控件传值，保留记录面板独立的样式和状态色。
const surface = inject(projectSurfaceKey, null)
const controlTheme = computed(() => {
  const overrides = projectControls(surface?.value)
  if (!overrides) return theme
  return { common: { ...theme.common, ...overrides.common }, Button: { ...theme.Button, ...overrides.Button } }
})
const inputTheme = computed<GlobalThemeOverrides['Input']>(() => {
  const vars = surface?.value
  if (!vars) return
  const focus = '1px solid ' + vars['--yk-theme-primary']
  return {
    color: vars['--yk-theme-bg'],
    colorFocus: vars['--yk-theme-bg'],
    colorFocusError: vars['--yk-theme-bg'],
    textColor: vars['--yk-theme-text'],
    placeholderColor: vars['--yk-theme-muted'],
    caretColor: vars['--yk-theme-text'],
    borderRadius: vars['--yk-theme-radius'],
    border: '1px solid ' + vars['--yk-theme-line'],
    borderHover: focus,
    borderFocus: focus,
    boxShadowFocus: '0 0 0 2px color-mix(in srgb, var(--yk-theme-primary) 30%, transparent)',
  }
})

function errorText(message: string) {
  const translations = errorTranslations.get(message)
  return translations ? t(message, ...translations) : message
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
    <NConfigProvider abstract :theme-overrides="controlTheme">
      <div class="form-block" :lang="locale" :data-scheme="surface?.['--yk-theme-scheme']">
        <div class="form-block-content">
          <p v-if="!live" :id="id + '-sample'" class="form-block-sample">
            <IconInfoCircle class="form-block-icon" aria-hidden="true" />
            {{
              t(
                '样例模式：内容仅保存在内存中，不会发送。退出预览后清空。',
                '範例模式：內容僅保存在記憶體中，不會傳送。離開預覽後清空。',
                'Sample mode: Entries stay in memory and are never sent. They are cleared when you exit the preview.',
              )
            }}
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
            <NButton
              class="form-block-retry"
              type="primary"
              :color="surface?.['--yk-theme-primary']"
              secondary
              @click="restart"
            >{{ t('再次填写', '再次填寫', 'Fill out again') }}</NButton>
          </div>

          <!-- 输入不进入设计文档；仅打开本人记录的预览在组件内暂存样例。 -->
          <form
            v-else
            :key="preview ? 'preview' : 'design'"
            ref="form"
            class="form-block-fields"
            autocomplete="off"
            :aria-label="live ? t('访客表单', '訪客表單', 'Visitor form') : t('样例表单', '範例表單', 'Sample form')"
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
                :theme-overrides="inputTheme"
                :readonly="pending"
                :maxlength="
                  !live ? undefined : field.kind === 'textarea' ? 2000 : field.kind === 'email' ? 254 : 500
                "
                size="large"
                :type="field.kind === 'textarea' ? 'textarea' : 'text'"
                :rows="4"
                :placeholder="field.kind === 'email' ? 'name@example.com' : t('请输入', '請輸入', 'Enter text')"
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
                errorText(errors[index])
              }}</span>
            </div>
            <div class="form-block-actions">
              <p v-if="failure" role="alert" class="form-block-error">{{ errorText(failure) }}</p>
              <NButton
                :loading="pending"
                class="form-block-submit"
                size="large"
                type="primary"
                attr-type="submit"
                :color="surface?.['--yk-theme-primary']"
                :text-color="surface?.['--yk-theme-on']"
                :bordered="!surface"
              >
                <span class="form-block-message">{{ config.submit }}</span>
              </NButton>
            </div>
          </form>
          <FormRecords
            v-if="config.records?.access === 'owner'"
            :key="JSON.stringify([formId, preview])"
            ref="history"
            class="form-block-records"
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
  color-scheme: var(--yk-theme-scheme, light);
  background: var(--yk-theme-surface, #fff);
  color: var(--yk-theme-text, #171e2d);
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
  color: var(--yk-theme-muted, #536177);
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
  color: var(--form-error, #b12b34);
}

.form-block[data-scheme='dark'] {
  --form-error: #ff9ca4;
  --form-success-bg: #13392d;
  --form-success: #9ce7c4;
}

/* 记录面板使用固定的浅色状态色，保持原有前景和底色配对。 */
.form-block[data-scheme] .form-block-records {
  color-scheme: light;
  color: #171e2d;
  background: #fff;
}

.form-block-error {
  font-size: 13px;
}

.form-block-actions {
  width: 100%;
  min-width: 0;
}

.form-block[data-scheme] .form-block-submit,
.form-block[data-scheme] .form-block-retry {
  border-radius: var(--yk-theme-radius);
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
  border-radius: var(--yk-theme-radius, 6px);
  background: var(--form-success-bg, #edf8f3);
  color: var(--form-success, #176346);
  font-size: 14px;
}

.form-block-notice:focus-visible,
.form-block-submit:focus-visible,
.form-block-retry:focus-visible {
  outline: 2px solid var(--yk-theme-primary, #254bd1);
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
