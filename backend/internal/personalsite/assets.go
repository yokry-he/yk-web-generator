package personalsite

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
)

const svgNamespace = "http://www.w3.org/2000/svg"

var unsafeSVGURL = regexp.MustCompile(`(?i)(?:https?:|data:|javascript:|//|url\s*\()`)
var safeSVGPaint = regexp.MustCompile(`^(?:none|#[0-9A-Fa-f]{3,8})$`)

var allowedSVGElements = map[string]bool{
	"svg": true, "title": true, "desc": true, "rect": true,
	"circle": true, "path": true,
}

var allowedSVGAttributes = map[string]bool{
	"xmlns": true, "width": true, "height": true, "viewBox": true,
	"role": true, "aria-labelledby": true, "id": true, "x": true, "y": true,
	"rx": true, "fill": true, "stroke": true, "stroke-width": true,
	"cx": true, "cy": true, "r": true, "d": true, "stroke-linecap": true,
	"stroke-linejoin": true, "stroke-dasharray": true,
}

func validateSVGAsset(raw []byte, asset PackageAsset) error {
	if asset.MIMEType != "image/svg+xml" {
		return fmt.Errorf("asset %s has a non-SVG MIME type", asset.ID)
	}
	decoder := xml.NewDecoder(bytes.NewReader(raw))
	decoder.Strict = true
	depth, roots := 0, 0
	stack := []string{}
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("asset %s contains invalid XML: %w", asset.ID, err)
		}
		switch current := token.(type) {
		case xml.Directive:
			return fmt.Errorf("asset %s contains a prohibited XML directive", asset.ID)
		case xml.ProcInst:
			return fmt.Errorf("asset %s contains a prohibited processing instruction", asset.ID)
		case xml.StartElement:
			depth++
			if depth > 32 {
				return fmt.Errorf("asset %s exceeds SVG depth budget", asset.ID)
			}
			if current.Name.Space != svgNamespace || !allowedSVGElements[current.Name.Local] {
				return fmt.Errorf("asset %s contains prohibited SVG element %s", asset.ID, current.Name.Local)
			}
			if depth == 1 {
				roots++
				if current.Name.Local != "svg" {
					return fmt.Errorf("asset %s root must be SVG", asset.ID)
				}
			}
			seen := map[string]bool{}
			attributes := map[string]string{}
			for _, attribute := range current.Attr {
				qualified := attribute.Name.Space + "|" + attribute.Name.Local
				if seen[qualified] {
					return fmt.Errorf("asset %s contains duplicate attribute %s", asset.ID, attribute.Name.Local)
				}
				seen[qualified] = true
				if attribute.Name.Space != "" || !allowedSVGAttributes[attribute.Name.Local] || strings.HasPrefix(strings.ToLower(attribute.Name.Local), "on") || attribute.Name.Local == "href" {
					return fmt.Errorf("asset %s contains prohibited SVG attribute %s", asset.ID, attribute.Name.Local)
				}
				if depth != 1 && attribute.Name.Local == "xmlns" {
					return fmt.Errorf("asset %s cannot redefine an XML namespace", asset.ID)
				}
				if attribute.Name.Local != "xmlns" && unsafeSVGURL.MatchString(attribute.Value) {
					return fmt.Errorf("asset %s contains prohibited SVG URL content", asset.ID)
				}
				if (attribute.Name.Local == "fill" || attribute.Name.Local == "stroke") && !safeSVGPaint.MatchString(attribute.Value) {
					return fmt.Errorf("asset %s contains unsupported SVG paint", asset.ID)
				}
				attributes[attribute.Name.Local] = attribute.Value
			}
			if depth == 1 {
				if attributes["xmlns"] != svgNamespace {
					return fmt.Errorf("asset %s root namespace is invalid", asset.ID)
				}
				if err := validateSVGDimensions(attributes, asset); err != nil {
					return err
				}
			}
			stack = append(stack, current.Name.Local)
		case xml.EndElement:
			if len(stack) == 0 || stack[len(stack)-1] != current.Name.Local {
				return fmt.Errorf("asset %s contains mismatched SVG elements", asset.ID)
			}
			stack = stack[:len(stack)-1]
			depth--
		case xml.CharData:
			if strings.TrimSpace(string(current)) != "" && (len(stack) == 0 || (stack[len(stack)-1] != "title" && stack[len(stack)-1] != "desc")) {
				return fmt.Errorf("asset %s contains text outside title or description", asset.ID)
			}
		case xml.Comment:
			return fmt.Errorf("asset %s contains a prohibited XML comment", asset.ID)
		}
	}
	if roots != 1 || depth != 0 || len(stack) != 0 {
		return fmt.Errorf("asset %s must contain exactly one complete SVG root", asset.ID)
	}
	return nil
}

func validateSVGDimensions(attributes map[string]string, asset PackageAsset) error {
	width, err := strconv.Atoi(attributes["width"])
	if err != nil || width != asset.Width {
		return fmt.Errorf("asset %s SVG dimensions do not match manifest", asset.ID)
	}
	height, err := strconv.Atoi(attributes["height"])
	if err != nil || height != asset.Height {
		return fmt.Errorf("asset %s SVG dimensions do not match manifest", asset.ID)
	}
	viewBox := strings.Fields(attributes["viewBox"])
	want := []string{"0", "0", strconv.Itoa(asset.Width), strconv.Itoa(asset.Height)}
	if len(viewBox) != len(want) {
		return fmt.Errorf("asset %s SVG dimensions do not match manifest", asset.ID)
	}
	for index := range want {
		if viewBox[index] != want[index] {
			return fmt.Errorf("asset %s SVG dimensions do not match manifest", asset.ID)
		}
	}
	return nil
}
