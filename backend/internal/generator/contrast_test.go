package generator

import (
	"math"
	"testing"
)

func TestContrastRatioKnownPairs(t *testing.T) {
	for _, test := range []struct {
		name, first, second string
		want                float64
	}{
		{name: "black_on_white", first: "#000000", second: "#ffffff", want: 21.0},
		{name: "same_color", first: "#2563eb", second: "#2563eb", want: 1.0},
		{name: "order_independent", first: "#ffffff", second: "#000000", want: 21.0},
		{name: "short_hex", first: "#999", second: "#ffffff", want: 2.849},
	} {
		t.Run(test.name, func(t *testing.T) {
			ratio, ok := contrastRatioHex(test.first, test.second)
			if !ok {
				t.Fatalf("pair %s/%s not accepted", test.first, test.second)
			}
			if math.Abs(ratio-test.want) > 0.001 {
				t.Fatalf("contrast %s/%s = %.4f, want %.4f", test.first, test.second, ratio, test.want)
			}
		})
	}
}

func TestContrastRatioHexRejectsInvalidColors(t *testing.T) {
	for _, first := range []string{"", "blue", "#12345", "#xyzxyz"} {
		if _, ok := contrastRatioHex(first, "#ffffff"); ok {
			t.Fatalf("invalid color %q accepted", first)
		}
	}
	if _, ok := contrastRatioHex("#000000", "not-a-color"); ok {
		t.Fatal("invalid second color accepted")
	}
}

func TestRelativeLuminanceBounds(t *testing.T) {
	black, _ := parseHexColor("#000000")
	white, _ := parseHexColor("#ffffff")
	if got := relativeLuminance(black); got != 0 {
		t.Fatalf("black luminance = %v, want 0", got)
	}
	if got := relativeLuminance(white); math.Abs(got-1) > 1e-9 {
		t.Fatalf("white luminance = %v, want 1", got)
	}
}
