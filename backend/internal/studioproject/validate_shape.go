package studioproject

import "math"

const maxShapeVertices = 12

// 顶点以交错的 X、Y 百分比整数保存，与前端 shape.ts 一致，不接受 CSS 或 SVG 文本。
func validShapePoints(value any) bool {
	raw, ok := value.([]any)
	if !ok || len(raw) < 6 || len(raw) > 2*maxShapeVertices || len(raw)%2 != 0 {
		return false
	}
	var points [2 * maxShapeVertices]int
	for i, item := range raw {
		n, ok := item.(float64)
		if !ok || n < 0 || n > 100 || math.Trunc(n) != n {
			return false
		}
		points[i] = int(n)
	}
	// 零面积和重复点会使图形塌缩或顶点重叠，不能作为可编辑轮廓。
	seen := make(map[int]bool, len(raw)/2)
	area := 0
	for i := 0; i < len(raw); i += 2 {
		key := points[i]*101 + points[i+1]
		if seen[key] {
			return false
		}
		seen[key] = true
		next := (i + 2) % len(raw)
		area += points[i]*points[next+1] - points[next]*points[i+1]
	}
	return area != 0
}
