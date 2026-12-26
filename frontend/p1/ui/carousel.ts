/** 只将显示序号折回数组范围，运动的起点和终点始终在同一条连续数轴上。 */
export function cyclicIndex(step: number, count: number) {
  return count ? ((step % count) + count) % count : 0
}

export function slideOffset(index: number, position: number, count: number) {
  return cyclicIndex(index - position + count / 2, count) - count / 2
}

/** 正面沿横轴推进，越过两翼后向深处绕回。背面交接时位于中心线并完全不可见。 */
export function slidePose(index: number, position: number, count: number) {
  const offset = slideOffset(index, position, count)
  const distance = Math.abs(offset)
  // 仅两张时两个面沿椭圆对转，避免处于正后方的卡片完全被遮挡。
  const pair = count === 2
  const depth = pair ? (1 - Math.cos(offset * Math.PI)) / 2 : Math.min(distance, 1)
  const back = pair ? 0 : Math.min(1, Math.max(0, (distance - 1) * 2))
  // 静止时主卡压住侧卡。交接前先向两边让出空间，避免层级互换时封面突然跳到前景。
  const travel = depth + 0.62 * depth * (1 - depth)
  const x = pair
    ? Math.sin(offset * Math.PI) * 0.7 + depth - 0.48
    : Math.sign(offset) * travel * (1 - back * back)
  return {
    '--orbit-x': x,
    '--orbit-depth': depth + back,
    '--orbit-caption': Math.max(0, 1 - distance * 2),
    opacity: 1 - back ** 2,
    zIndex: Math.round(100 * (2 - depth - back)),
  }
}
