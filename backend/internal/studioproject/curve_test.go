package studioproject

import "testing"

func TestScrollCurve(t *testing.T) {
	for curve, valid := range map[string]bool{
		"[0,0.24,0.66,1]": true,
		"null":            false, "[]": false, "[0,1,0]": false,
		"[0,0,0,0,1]": false, "[0,-1,1,0]": false, "[0,0,0,1.1]": false,
	} {
		fields := `"motion":{"trigger":"scroll-pair","clips":[{"effect":"rise","duration":400,"delay":0,"easing":"ease-out","curve":` + curve + `}]}`
		checkDocument(t, withDesign(flowButton(fields)), valid)
	}
}
