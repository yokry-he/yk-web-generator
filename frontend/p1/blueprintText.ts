// 对发送前和导入时的文本执行同一组检查，仅规范化用于检测的副本。
const unsafe =
  /[<>{}@\\\x60\p{Cc}\p{Cf}\p{Cs}]|(?:https?|ftp|file|blob|data|mailto|tel|javascript|vbscript):|\/\/|www\.|[a-z0-9-]+\.[a-z]{2,}\b|\b(?:\d{1,3}\.){3}\d{1,3}\b|\]\(/iu
const code =
  /(?:alert|eval|fetch|prompt|confirm|function|setTimeout|setInterval|import|require)\(|\bon[a-z]+=|\b(?:window|document|globalThis|location|localStorage|sessionStorage)[.[]/iu
const sensitive =
  /(?:\d[()+.-]*){8,}|(?:密钥|密码|令牌|口令|token|password|secret|api[_-]?key|\bid)[:=]|(?:sk|ghp)[_-][a-z0-9_-]{8,}|bearer[a-z0-9._-]{8,}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/iu

export function checkBlueprintText(text: string, field = '') {
  const compact = text.normalize('NFKC').replace(/\p{Z}/gu, '')
  if (unsafe.test(compact) || code.test(compact) || sensitive.test(compact))
    throw Error(field + '请仅使用纯文字，不要填写链接、代码、变量、密钥或个人联系方式')
}
