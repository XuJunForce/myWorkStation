package main

import (
	"archive/zip"
	"os"
	"strings"
	"testing"
)

func previewOfficeParts(t *testing.T, ext string, files map[string]string) filePreview {
	t.Helper()
	f, err := os.CreateTemp(t.TempDir(), "review")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	z := zip.NewWriter(f)
	for n, body := range files {
		w, e := z.Create(n)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = w.Write([]byte(body)); e != nil {
			t.Fatal(e)
		}
	}
	if e := z.Close(); e != nil {
		t.Fatal(e)
	}
	stat, e := f.Stat()
	if e != nil {
		t.Fatal(e)
	}
	return previewAttachment(AgentAttachment{Name: "附件" + ext, Size: stat.Size()}, f, stat.Size())
}

func TestReviewOfficePartOrder(t *testing.T) {
	rows := map[string]string{
		"xl/workbook.xml":            `<workbook xmlns:r="rel"><sheets><sheet sheetId="9" name="先看" r:id="B"/><sheet sheetId="2" name="次看" r:id="A"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="A" Target="worksheets/sheet1.xml"/><Relationship Id="B" Target="/xl/worksheets/sheet9.xml"/></Relationships>`,
		"xl/worksheets/sheet1.xml":   `<worksheet><row r="1"><c r="A1" t="b"><v>1</v></c></row></worksheet>`,
		"xl/worksheets/sheet9.xml":   `<worksheet><row r="13"><c r="B13" t="s"><v>0</v></c></row></worksheet>`,
		"xl/sharedStrings.xml":       `<sst><si><t>首选</t></si></sst>`,
	}
	p := previewOfficeParts(t, ".xlsx", rows)
	if len(p.Sheets) != 2 || p.Sheets[0].Title != "先看" || len(p.Sheets[0].Rows) != 13 || p.Sheets[0].Rows[12][1] != "首选" || p.Sheets[1].Rows[0][0] != "true" {
		t.Fatalf("tab mismatch %+v", p)
	}
	rows["xl/_rels/workbook.xml.rels"] = strings.ReplaceAll(rows["xl/_rels/workbook.xml.rels"], `Id="B"`, `Id="B" TargetMode="External"`)
	if previewOfficeParts(t, ".xlsx", rows).Kind != "binary" {
		t.Fatal("external relationship accepted")
	}
	pages := map[string]string{
		"ppt/presentation.xml":            `<presentation xmlns:r="rel"><sldIdLst><sldId id="181" r:id="two"/><sldId id="158" r:id="one"/></sldIdLst></presentation>`,
		"ppt/_rels/presentation.xml.rels": `<Relationships><Relationship Id="one" Target="slides/slide1.xml"/><Relationship Id="two" Target="slides/slide2.xml"/></Relationships>`,
		"ppt/slides/slide1.xml":           "<p><t>尾页</t></p>",
		"ppt/slides/slide2.xml":           "<p><t>首页</t></p>",
	}
	if s := previewOfficeParts(t, ".pptx", pages); len(s.Pages) != 2 || s.Pages[0] != "首页" || s.Pages[1] != "尾页" {
		t.Fatal("page mismatch", s)
	}
	if doc := previewOfficeParts(t, ".docx", map[string]string{"word/document.xml": "<body><p><t>行一</t></p><p><t>行二</t></p></body>"}); doc.Content != "行一\n行二" {
		t.Fatal("body mismatch")
	}
}
