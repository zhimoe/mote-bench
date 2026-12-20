package workspace

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"
)

func buildTestXLSX(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	writeEntry := func(name, content string) {
		t.Helper()
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	writeEntry("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>`)
	writeEntry("xl/workbook.xml", `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="销售" sheetId="1" r:id="rId1"/><sheet name="汇总" sheetId="2" r:id="rId2"/></sheets></workbook>`)
	writeEntry("xl/_rels/workbook.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>`)
	writeEntry("xl/sharedStrings.xml", `<?xml version="1.0"?><sst><si><t>产品</t></si><si><r><t>华</t></r><r><t>东</t></r></si></sst>`)
	writeEntry("xl/worksheets/sheet1.xml", `<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>区域</t></is></c><c r="D1" t="b"><v>1</v></c></row><row r="2"><c r="A2" t="str"><v>A型</v></c><c r="B2" t="s"><v>1</v></c><c r="C2"><v>42.5</v></c></row></sheetData></worksheet>`)

	var sheet2 bytes.Buffer
	sheet2.WriteString(`<?xml version="1.0"?><worksheet><sheetData>`)
	for r := 1; r <= maxSpreadsheetRows+5; r++ {
		fmt.Fprintf(&sheet2, `<row r="%d"><c r="A%d"><v>%d</v></c></row>`, r, r, r)
	}
	sheet2.WriteString(`</sheetData></worksheet>`)
	writeEntry("xl/worksheets/sheet2.xml", sheet2.String())
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func buildMinimalOLE2XLS(t *testing.T) []byte {
	t.Helper()
	rec := func(id uint16, payload []byte) []byte {
		var b bytes.Buffer
		_ = binary.Write(&b, binary.LittleEndian, id)
		_ = binary.Write(&b, binary.LittleEndian, uint16(len(payload)))
		b.Write(payload)
		return b.Bytes()
	}
	// Sheet substream: BOF + LABELSST + NUMBER + RK + EOF
	var sheet bytes.Buffer
	sheet.Write(rec(0x0809, make([]byte, 16)))
	labelSST := make([]byte, 10) // row 0, col 0, sst idx 0
	sheet.Write(rec(0x00FD, labelSST))
	num := make([]byte, 14)
	binary.LittleEndian.PutUint16(num[0:2], 0)
	binary.LittleEndian.PutUint16(num[2:4], 1)
	binary.LittleEndian.PutUint64(num[6:14], math.Float64bits(99.5))
	sheet.Write(rec(0x0203, num))
	rk := make([]byte, 10)
	binary.LittleEndian.PutUint16(rk[0:2], 1)
	binary.LittleEndian.PutUint16(rk[2:4], 0)
	binary.LittleEndian.PutUint32(rk[6:10], uint32(12345<<2)|3) // integer 12345 / 100 = 123.45
	sheet.Write(rec(0x027E, rk))
	sheet.Write(rec(0x000A, nil))

	// SST with one ASCII string "Name"
	var sstPayload bytes.Buffer
	_ = binary.Write(&sstPayload, binary.LittleEndian, uint32(1))
	_ = binary.Write(&sstPayload, binary.LittleEndian, uint32(1))
	_ = binary.Write(&sstPayload, binary.LittleEndian, uint16(4))
	sstPayload.WriteByte(0) // compressed ASCII
	sstPayload.WriteString("Name")
	sstRec := rec(0x00FC, sstPayload.Bytes())

	// Placeholder BOUNDSHEET ("Main") to calculate exact offset.
	bsHeader := func(offset uint32) []byte {
		var p bytes.Buffer
		_ = binary.Write(&p, binary.LittleEndian, offset)
		p.WriteByte(0) // visible
		p.WriteByte(0) // worksheet
		p.WriteByte(4) // len
		p.WriteByte(0) // ASCII
		p.WriteString("Main")
		return rec(0x0085, p.Bytes())
	}
	bof := rec(0x0809, make([]byte, 16))
	eof := rec(0x000A, nil)
	sheetOff := uint32(len(bof) + len(bsHeader(0)) + len(sstRec) + len(eof))

	var wb bytes.Buffer
	wb.Write(bof)
	wb.Write(bsHeader(sheetOff))
	wb.Write(sstRec)
	wb.Write(eof)
	wb.Write(sheet.Bytes())

	// Wrap workbook stream into minimal OLE2 compound file (sector size 512).
	const secSize = 512
	wbSectors := (wb.Len() + secSize - 1) / secSize
	dirSec := wbSectors
	fatSec := dirSec + 1
	totalSectors := fatSec + 1

	out := make([]byte, (1+totalSectors)*secSize)
	copy(out[0:8], ole2Magic)
	binary.LittleEndian.PutUint16(out[28:30], 0xFFFE)
	binary.LittleEndian.PutUint16(out[30:32], 9) // 512
	binary.LittleEndian.PutUint32(out[44:48], 1) // 1 FAT sector
	binary.LittleEndian.PutUint32(out[48:52], uint32(dirSec))
	binary.LittleEndian.PutUint32(out[56:60], 0) // miniCutoff 0 so WB stays in regular FAT
	binary.LittleEndian.PutUint32(out[68:72], 0xFFFFFFFE)
	binary.LittleEndian.PutUint32(out[76:80], uint32(fatSec))
	for i := 1; i < 109; i++ {
		binary.LittleEndian.PutUint32(out[76+i*4:80+i*4], 0xFFFFFFFF)
	}

	copy(out[secSize:], wb.Bytes())

	// Directory entries: Root (0), Workbook (1)
	dirOff := (1 + dirSec) * secSize
	writeDirName := func(ent []byte, s string) {
		for i, r := range s {
			binary.LittleEndian.PutUint16(ent[i*2:i*2+2], uint16(r))
		}
		binary.LittleEndian.PutUint16(ent[64:66], uint16((len(s)+1)*2))
	}
	rootEnt := out[dirOff : dirOff+128]
	writeDirName(rootEnt, "Root Entry")
	rootEnt[66] = 5
	binary.LittleEndian.PutUint32(rootEnt[116:120], 0xFFFFFFFE)
	wbEnt := out[dirOff+128 : dirOff+256]
	writeDirName(wbEnt, "Workbook")
	wbEnt[66] = 2
	binary.LittleEndian.PutUint32(wbEnt[116:120], 0)
	binary.LittleEndian.PutUint32(wbEnt[120:124], uint32(wb.Len()))

	fatOff := (1 + fatSec) * secSize
	for i := range wbSectors {
		next := uint32(i + 1)
		if i == wbSectors-1 {
			next = 0xFFFFFFFE
		}
		binary.LittleEndian.PutUint32(out[fatOff+i*4:fatOff+i*4+4], next)
	}
	binary.LittleEndian.PutUint32(out[fatOff+dirSec*4:fatOff+dirSec*4+4], 0xFFFFFFFE)
	binary.LittleEndian.PutUint32(out[fatOff+fatSec*4:fatOff+fatSec*4+4], 0xFFFFFFFD)
	return out
}

func TestParseXLSXMultiSheetAndTruncation(t *testing.T) {
	sheets, err := ParseSpreadsheet("report.xlsx", buildTestXLSX(t))
	if err != nil {
		t.Fatalf("ParseSpreadsheet xlsx: %v", err)
	}
	if len(sheets) != 2 {
		t.Fatalf("expected 2 sheets, got %d", len(sheets))
	}
	s1 := sheets[0]
	if s1.Name != "销售" || s1.TotalRows != 2 || s1.TotalCols != 4 {
		t.Fatalf("sheet1 meta = %+v", s1)
	}
	if s1.Rows[0][0] != "产品" || s1.Rows[0][1] != "区域" || s1.Rows[0][2] != "" || s1.Rows[0][3] != "TRUE" {
		t.Fatalf("sheet1 row0 = %#v", s1.Rows[0])
	}
	if s1.Rows[1][0] != "A型" || s1.Rows[1][1] != "华东" || s1.Rows[1][2] != "42.5" {
		t.Fatalf("sheet1 row1 = %#v", s1.Rows[1])
	}
	s2 := sheets[1]
	if s2.Name != "汇总" || !s2.TruncatedRows || s2.TotalRows != maxSpreadsheetRows+5 || len(s2.Rows) != maxSpreadsheetRows {
		t.Fatalf("sheet2 truncation = name:%q total:%d rows:%d trunc:%v", s2.Name, s2.TotalRows, len(s2.Rows), s2.TruncatedRows)
	}
}

func TestParseXLSBIFF8(t *testing.T) {
	sheets, err := ParseSpreadsheet("legacy.xls", buildMinimalOLE2XLS(t))
	if err != nil {
		t.Fatalf("ParseSpreadsheet xls: %v", err)
	}
	if len(sheets) != 1 || sheets[0].Name != "Main" {
		t.Fatalf("xls sheets = %+v", sheets)
	}
	if sheets[0].Rows[0][0] != "Name" || sheets[0].Rows[0][1] != "99.5" || sheets[0].Rows[1][0] != "123.45" {
		t.Fatalf("xls rows = %#v", sheets[0].Rows)
	}
}

func TestParseSampleFixtureAndPreview(t *testing.T) {
	fixture := filepath.Join("..", "..", "desktop-eval", "fixtures", "sample.xlsx")
	raw, err := os.ReadFile(fixture)
	if err != nil {
		t.Skipf("fixture missing: %v", err)
	}
	sheets, err := ParseSpreadsheet("sample.xlsx", raw)
	if err != nil || len(sheets) == 0 {
		t.Fatalf("sample.xlsx parse failed: %+v %v", sheets, err)
	}
	store, dir := newWorkspace(t)
	if err := os.WriteFile(filepath.Join(dir, "sample.xlsx"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	pv, err := store.Preview(dir, "sample.xlsx")
	if err != nil || len(pv.Sheets) == 0 {
		t.Fatalf("workspace.Preview(sample.xlsx) = %+v %v", pv, err)
	}
}
