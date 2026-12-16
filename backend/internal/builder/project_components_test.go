package builder

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"math/rand"
	"reflect"
	"testing"
)

func TestProjectComponentCaptureAndInverse(t *testing.T) {
	doc := FixtureDocument()
	loc, _ := locate(&doc, "hero-main")
	definition := ProjectComponent{Name: "横幅", Root: loc.node, Fields: []ProjectField{{Key: "headline", Label: "标题", NodeID: "hero-main", Property: "heading"}}}
	command := Command{Type: CommandSaveProjectComponent, DefinitionID: "hero", Definition: &definition, SourceNodeID: "hero-main"}
	payload, err := json.Marshal(command)
	if err != nil {
		t.Fatal(err)
	}
	var decoded Command
	if err = json.Unmarshal(payload, &decoded); err != nil {
		t.Fatal(err)
	}
	saved, inverse, err := ApplyCommand(doc, FixtureRegistry(), decoded)
	if err != nil {
		t.Fatal(err)
	}
	instance, _ := locate(&saved, "hero-main")
	if instance.node.ComponentType != "project.instance" || saved.ProjectComponents["hero"].Root.ComponentType != "content.hero" {
		t.Fatal("保存后来源节点或定义不正确")
	}
	restored, _, err := ApplyCommand(saved, FixtureRegistry(), inverse)
	if err != nil || !reflect.DeepEqual(doc, restored) {
		t.Fatalf("撤销失败: %v", err)
	}
	for _, values := range []string{`{"headline":"标题"}`, `{"missing":"x"}`, `{"headline":null}`, `{"headline":5}`, `{"headline":"x","headline":"y"}`, `{"constructor":"x"}`} {
		_, _, err = ApplyCommand(saved, FixtureRegistry(), Command{Type: CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"values": values}})
		if (err == nil) != (values == `{"headline":"标题"}`) {
			t.Fatalf("覆盖值校验: %s: %v", values, err)
		}
	}
}

func TestProjectComponentBoundaries(t *testing.T) {
	doc := FixtureDocument()
	source, _ := locate(&doc, "home-hero-container")
	def := ProjectComponent{Name: "容器", Root: source.node, Fields: []ProjectField{{Key: "heading", Label: "标题", NodeID: "hero-main", Property: "heading"}}}
	capture := Command{Type: CommandSaveProjectComponent, DefinitionID: "group", Definition: &def, SourceNodeID: source.node.ID}
	saved, _, err := ApplyCommand(doc, FixtureRegistry(), capture)
	if err != nil {
		t.Fatal(err)
	}
	commands, err := CloneCommands([]Command{capture})
	if err != nil {
		t.Fatal(err)
	}
	commands[0].Definition.Fields[0].Label = "覆盖"
	commands[0].Definition.Root.Editor.Label = "改变"
	if def.Fields[0].Label == "覆盖" || source.node.Editor.Label == "改变" {
		t.Fatal("命令克隆共享可变字段")
	}
	// 定义的根节点局部 ID 可与实例相同，定义中的普通节点亦有自己的 ID 空间。
	copied, err := CloneDocument(saved)
	if err != nil {
		t.Fatal(err)
	}
	copied.ProjectComponents["group"].Root.Children["default"][0].Props["heading"] = "独立"
	if saved.ProjectComponents["group"].Root.Children["default"][0].Props["heading"] == "独立" {
		t.Fatal("文档克隆共享定义节点")
	}
	instance, _ := locate(&saved, "home-hero-container")
	for _, mutate := range []func(*ProjectComponent){
		func(d *ProjectComponent) { d.Root = instance.node },
		func(d *ProjectComponent) { d.Fields[0].Key = "constructor" },
		func(d *ProjectComponent) { d.Fields[0].Property = "unknown" },
		func(d *ProjectComponent) { d.Fields = append(d.Fields, d.Fields[0]) },
		func(d *ProjectComponent) { d.Root = d.Root.Children["default"][0] },
	} {
		d, err := cloneProjectComponentAllocated(saved.ProjectComponents["group"])
		if err != nil {
			t.Fatal(err)
		}
		mutate(&d)
		if _, _, err := ApplyCommand(saved, FixtureRegistry(), Command{Type: CommandSaveProjectComponent, DefinitionID: "group", Definition: &d}); err == nil {
			t.Fatal("接受非法定义或与既有实例不兼容的放置关系")
		}
	}
	for _, payload := range []string{
		`{"type":"SaveProjectComponent","definitionId":"a","definition":null}`,
		`{"type":"SaveProjectComponent","definitionId":"a","definition":{"name":"a","fields":[]},"other":1}`,
		`{"type":"SaveProjectComponent","definitionId":"a","definition":{},"sourceNodeId":null}`,
	} {
		var command Command
		if json.Unmarshal([]byte(payload), &command) == nil {
			t.Fatal("未拒绝无效命令字段")
		}
	}
}

func TestCaptureProjectComponentRequiresCurrentUnlockedSubtree(t *testing.T) {
	doc := FixtureDocument()
	source, _ := locate(&doc, "hero-main")
	source.node.Responsive["precise"] = ResponsiveValue{Base: json.Number("9007199254740993")}
	root, err := cloneNodeTree(source.node)
	if err != nil {
		t.Fatal(err)
	}
	root.Responsive["precise"] = ResponsiveValue{Base: json.Number("9007199254740992")}
	command := Command{Type: CommandSaveProjectComponent, DefinitionID: "hero", SourceNodeID: root.ID, Definition: &ProjectComponent{Name: "主视觉", Root: root, Fields: []ProjectField{}}}
	saved, _, err := ApplyCommand(doc, FixtureRegistry(), command)
	if err != nil {
		t.Fatal(err)
	}
	if got := saved.ProjectComponents["hero"].Root.Responsive["precise"].Base; got != json.Number("9007199254740993") {
		t.Fatalf("捕获丢失了存储数值精度: %v", got)
	}
	root.Props["heading"] = "过时的标题"
	if _, _, err := ApplyCommand(doc, FixtureRegistry(), command); err == nil {
		t.Fatal("应该拒绝过时的子树")
	}
	root.Props["heading"] = source.node.Props["heading"]
	source.parent.Editor.Locked = true
	if _, _, err := ApplyCommand(doc, FixtureRegistry(), command); err == nil {
		t.Fatal("应该拒绝捕获已锁定容器中的节点")
	}
}

func TestProjectImageOverrideUsesOriginalAssetSchema(t *testing.T) {
	doc := FixtureDocument()
	container, _ := locate(&doc, "home-hero-container")
	r := FixtureRegistry()
	descriptor, _ := r.Get("content.image", 1)
	source := node("cover", NodeComponent, descriptor.Type, descriptor.DefaultProps, map[string][]*Node{}, "")
	container.node.Children["default"] = append(container.node.Children["default"], source)
	definition := ProjectComponent{Name: "封面", Root: source, Fields: []ProjectField{{Key: "cover", Label: "封面图片", NodeID: source.ID, Property: "src"}}}
	saved, _, err := ApplyCommand(doc, r, Command{Type: CommandSaveProjectComponent, DefinitionID: "cover", SourceNodeID: source.ID, Definition: &definition})
	if err != nil {
		t.Fatal(err)
	}
	// 生成合法 JPEG，长度覆盖旧版 16KiB 字符串限制。
	picture := image.NewRGBA(image.Rect(0, 0, 220, 220))
	random := rand.New(rand.NewSource(27))
	for y := 0; y < 220; y++ {
		for x := 0; x < 220; x++ {
			picture.SetRGBA(x, y, color.RGBA{R: uint8(random.Intn(256)), G: uint8(random.Intn(256)), B: uint8(random.Intn(256)), A: 255})
		}
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, picture, nil); err != nil {
		t.Fatal(err)
	}
	inline := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes())
	if len(inline) < 16384 || encoded.Len() > 48*1024 {
		t.Fatalf("覆盖图测试大小偏离预期: %d", encoded.Len())
	}
	for _, input := range []struct {
		value string
		valid bool
	}{{inline, true}, {"javascript:alert(1)", false}, {"unknown-image-id", false}} {
		values, _ := json.Marshal(map[string]string{"cover": input.value})
		_, _, err := ApplyCommand(saved, r, Command{Type: CommandUpdateProps, NodeID: source.ID, Patch: map[string]any{"values": string(values)}})
		if (err == nil) != input.valid {
			t.Fatalf("封面校验不符: %v", err)
		}
	}
}
