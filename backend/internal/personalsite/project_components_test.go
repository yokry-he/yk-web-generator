package personalsite

import (
	"bytes"
	"encoding/json"
	"testing"

	"yk-web-generator/backend/internal/builder"
)

func TestVisitorExpandsPinnedProjectComponentsAndStripsAuthorData(t *testing.T) {
	doc := builder.FixtureDocument()
	section := doc.Pages[0].Root.Children["default"][0]
	group := section.Children["default"][0]
	hero := group.Children["default"][0]
	hero.Bindings["heading"] = builder.DataBinding{SourceID: "private-source", Path: "headline"}
	doc.DataSources["private-source"] = map[string]any{"headline": "绑定标题", "unbound": "未授权草稿"}
	def := builder.ProjectComponent{Name: "仅编辑器可见的定义名", Root: group, Fields: []builder.ProjectField{{Key: "headline", Label: "仅编辑器可见的字段名", NodeID: hero.ID, Property: "heading"}}}
	r := builder.PersonalSiteRegistry()
	apply := func(d builder.Document, c builder.Command) builder.Document {
		t.Helper()
		next, _, err := builder.ApplyCommand(d, r, c)
		if err != nil {
			t.Fatal(err)
		}
		return next
	}
	pinned := apply(doc, builder.Command{Type: builder.CommandSaveProjectComponent, DefinitionID: "private-definition", SourceNodeID: group.ID, Definition: &def})
	pinned = apply(pinned, builder.Command{Type: builder.CommandDuplicateNode, NodeID: group.ID, NewIDs: map[string]string{group.ID: "second-instance"}})
	pinned = apply(pinned, builder.Command{Type: builder.CommandUpdateProps, NodeID: "second-instance", Patch: map[string]any{"values": `{"headline":"仅第二实例"}`}})
	changed := pinned.ProjectComponents["private-definition"]
	changed.Root = doc.Pages[0].Root.Children["default"][0].Children["default"][0]
	changed.Root.Children["default"][0].Props["eyebrow"] = "新草稿"
	draft := apply(pinned, builder.Command{Type: builder.CommandSaveProjectComponent, DefinitionID: "private-definition", Definition: &changed})
	verify := func(d builder.Document) []byte {
		t.Helper()
		before, _ := json.Marshal(d)
		data, err := VisitorPayload(d)
		if err != nil {
			t.Fatal(err)
		}
		after, _ := json.Marshal(d)
		if !bytes.Equal(before, after) {
			t.Fatal("投影修改了版本快照")
		}
		for _, secret := range []string{"project.instance", "private-definition", "projectComponents", "仅编辑器可见", "private-source", "未授权草稿", "Main hero"} {
			if bytes.Contains(data, []byte(secret)) {
				t.Fatalf("访客页面泄露编辑数据 %q", secret)
			}
		}
		var visitor struct {
			Pages []builder.Page `json:"pages"`
		}
		if err := json.Unmarshal(data, &visitor); err != nil {
			t.Fatal(err)
		}
		groups := visitor.Pages[0].Root.Children["default"][0].Children["default"]
		first, second := groups[0].Children["default"][0], groups[1].Children["default"][0]
		if groups[0].ID != group.ID || groups[1].ID != "second-instance" || first.ID == second.ID || first.Props["heading"] != "绑定标题" || second.Props["heading"] != "仅第二实例" {
			t.Fatalf("绑定、覆盖或 ID 不正确: %v %v", first, second)
		}
		return data
	}
	if bytes.Contains(verify(pinned), []byte("新草稿")) || !bytes.Contains(verify(draft), []byte("新草稿")) {
		t.Fatal("编辑后的内容泄露到已发布版本")
	}
}
