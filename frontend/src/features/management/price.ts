// SQL 整数可能超出 JavaScript 安全整数范围，始终以十进制字符串拆分元和分。
export function priceInYuan(cents: string): string {
  const digits = cents.padStart(3, '0')
  return digits.slice(0, -2) + '.' + digits.slice(-2)
}
