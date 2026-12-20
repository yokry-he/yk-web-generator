// 只声明用到的浏览器能力，不要求项目的 DOM 类型已包含 Prompt API。
type TextLanguage = { type: 'text'; languages: string[] }
type LanguageOptions = { expectedInputs: TextLanguage[]; expectedOutputs: TextLanguage[] }
interface WritingSession {
  prompt(input: string, options: { signal: AbortSignal; responseConstraint: object }): Promise<string>
  destroy(): void
}
interface LocalModel {
  availability(options: LanguageOptions): Promise<string>
  create(options: LanguageOptions & { signal: AbortSignal }): Promise<WritingSession>
}

function chineseText(): LanguageOptions {
  return {
    expectedInputs: [{ type: 'text', languages: ['zh'] }],
    expectedOutputs: [{ type: 'text', languages: ['zh'] }],
  }
}

// 约束生成格式；字段归属、重复键和文案内容由上层结合当前选区校验。
const responseConstraint = {
  type: 'object',
  additionalProperties: false,
  required: ['changes'],
  properties: {
    changes: {
      type: 'array',
      minItems: 1,
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'text'],
        properties: {
          key: { type: 'string', pattern: '^T[1-9][0-9]*$' },
          text: { type: 'string', minLength: 1, maxLength: 500 },
        },
      },
    },
  },
}

async function availableModel() {
  try {
    const model = (globalThis as { LanguageModel?: LocalModel }).LanguageModel
    if (typeof model?.availability !== 'function' || typeof model.create !== 'function') return null
    const status = await model.availability(chineseText())
    return status === 'available' ? model : null
  } catch {
    // 缺少权限或不认识语言选项时视为不可用，不回退到未限定语言的会话。
    return null
  }
}

export async function canWriteLocally(): Promise<boolean> {
  return (await availableModel()) !== null
}

async function request(prompt: string, signal: AbortSignal, constraint: object) {
  let session: WritingSession | undefined
  function release() {
    const current = session
    session = undefined
    current?.destroy()
  }
  async function generate() {
    const model = await availableModel()
    if (signal.aborted || !model) return null
    session = await model.create({ ...chineseText(), signal })
    // 创建可能晚于取消和外层 finally，迟到的会话不能收到文案。
    if (signal.aborted) {
      release()
      return null
    }
    return session.prompt(prompt, { signal, responseConstraint: constraint })
  }

  // availability 不接收 signal；即使实现未及时响应取消，也应立即结束等待。
  let stop!: () => void
  const cancelled = new Promise<null>((resolve) => { stop = () => resolve(null) })
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([cancelled, generate()])
  } finally {
    signal.removeEventListener('abort', stop)
    release()
  }
}

function cancelledError() {
  return new DOMException('已取消本地文案生成', 'AbortError')
}

/** 只供用户主动生成时调用。取消、改选或卸载时由调用方中止本次 signal。 */
export async function writeLocally(prompt: string, signal: AbortSignal, constraint: object = responseConstraint): Promise<string> {
  if (signal.aborted) throw cancelledError()
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('请输入文案生成要求')
  let result: string | null
  try {
    result = await request(prompt, signal, constraint)
  } catch {
    // 浏览器异常和 signal.reason 可能携带原始输入，不记录也不作为 cause 传递。
    if (signal.aborted) throw cancelledError()
    throw new Error('本地文案生成失败，请重试或手动编辑')
  }
  if (signal.aborted) throw cancelledError()
  if (typeof result !== 'string') throw new Error('当前浏览器没有可用的中文本地模型')
  return result
}
