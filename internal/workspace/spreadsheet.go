package workspace

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf16"
)

const (
	maxSpreadsheetSheets    = 20
	maxSpreadsheetRows      = 500
	maxSpreadsheetCols      = 80
	maxSpreadsheetXMLBytes  = 32 << 20
	maxSpreadsheetFileBytes = 8 << 20
)

// SheetPreview contains parsed rows and truncation metadata for one worksheet.
type SheetPreview struct {
	Name          string     `json:"name"`
	Rows          [][]string `json:"rows"`
	TotalRows     int        `json:"totalRows"`
	TotalCols     int        `json:"totalCols"`
	TruncatedRows bool       `json:"truncatedRows,omitempty"`
	TruncatedCols bool       `json:"truncatedCols,omitempty"`
}

// IsSpreadsheetName reports whether name is a supported Excel extension.
func IsSpreadsheetName(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".xlsx", ".xlsm", ".xls":
		return true
	}
	return false
}

// ParseSpreadsheet parses .xlsx/.xlsm (OOXML) or .xls (BIFF8 OLE2) workbooks
// into multi-sheet previews without external Office dependencies.
func ParseSpreadsheet(name string, data []byte) ([]SheetPreview, error) {
	if len(data) == 0 {
		return nil, errors.New("电子表格文件为空")
	}
	switch strings.ToLower(filepath.Ext(name)) {
	case ".xlsx", ".xlsm":
		return parseXLSX(data)
	case ".xls":
		if bytes.HasPrefix(data, []byte("PK\x03\x04")) {
			return parseXLSX(data)
		}
		return parseXLS(data)
	default:
		return nil, fmt.Errorf("不支持的电子表格格式：%s", filepath.Ext(name))
	}
}

/* ------------------------------------------------------------------ OOXML */

func parseXLSX(data []byte) ([]SheetPreview, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("无法读取 XLSX 压缩包：%w", err)
	}
	files := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		files[strings.TrimPrefix(path.Clean(strings.ReplaceAll(f.Name, `\`, "/")), "/")] = f
	}
	readZip := func(name string) ([]byte, error) {
		f, ok := files[name]
		if !ok {
			return nil, errors.New("missing entry " + name)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		b, err := io.ReadAll(io.LimitReader(rc, maxSpreadsheetXMLBytes+1))
		if err != nil {
			return nil, err
		}
		if len(b) > maxSpreadsheetXMLBytes {
			return nil, fmt.Errorf("工作表 %s 体积超出解析上限", name)
		}
		return b, nil
	}

	var shared []string
	if raw, err := readZip("xl/sharedStrings.xml"); err == nil {
		shared = parseSharedStrings(raw)
	}

	rels := map[string]string{}
	if raw, err := readZip("xl/_rels/workbook.xml.rels"); err == nil {
		rels = parseWorkbookRels(raw)
	}

	var refs []sheetRef
	if raw, err := readZip("xl/workbook.xml"); err == nil {
		refs = parseWorkbookSheets(raw, rels)
	}
	if len(refs) == 0 {
		for _, f := range zr.File {
			clean := strings.TrimPrefix(path.Clean(strings.ReplaceAll(f.Name, `\`, "/")), "/")
			if strings.HasPrefix(clean, "xl/worksheets/sheet") && strings.HasSuffix(clean, ".xml") {
				refs = append(refs, sheetRef{Name: strings.TrimSuffix(path.Base(clean), ".xml"), Path: clean})
			}
		}
	}
	if len(refs) == 0 {
		return nil, errors.New("未在 XLSX 文件中找到工作表")
	}
	if len(refs) > maxSpreadsheetSheets {
		refs = refs[:maxSpreadsheetSheets]
	}

	sheets := make([]SheetPreview, 0, len(refs))
	for _, ref := range refs {
		raw, err := readZip(ref.Path)
		if err != nil {
			continue
		}
		sheets = append(sheets, parseWorksheetXML(ref.Name, raw, shared))
	}
	if len(sheets) == 0 {
		return nil, errors.New("无法解析 XLSX 中的工作表内容")
	}
	return sheets, nil
}

func parseSharedStrings(raw []byte) []string {
	var sst struct {
		Items []struct {
			Text string `xml:"t"`
			Runs []struct {
				Text string `xml:"t"`
			} `xml:"r"`
		} `xml:"si"`
	}
	if err := xml.Unmarshal(raw, &sst); err != nil {
		return nil
	}
	out := make([]string, len(sst.Items))
	for i, si := range sst.Items {
		if len(si.Runs) == 0 {
			out[i] = si.Text
			continue
		}
		var b strings.Builder
		for _, r := range si.Runs {
			b.WriteString(r.Text)
		}
		out[i] = b.String()
	}
	return out
}

func parseWorkbookRels(raw []byte) map[string]string {
	var doc struct {
		Rels []struct {
			ID     string `xml:"Id,attr"`
			Target string `xml:"Target,attr"`
		} `xml:"Relationship"`
	}
	out := map[string]string{}
	if err := xml.Unmarshal(raw, &doc); err != nil {
		return out
	}
	for _, rel := range doc.Rels {
		t := strings.ReplaceAll(strings.TrimSpace(rel.Target), `\`, "/")
		if strings.HasPrefix(t, "/") {
			t = strings.TrimPrefix(path.Clean(t), "/")
		} else {
			t = strings.TrimPrefix(path.Clean("xl/"+t), "/")
		}
		out[rel.ID] = t
	}
	return out
}

type sheetRef struct {
	Name string
	Path string
}

func parseWorkbookSheets(raw []byte, rels map[string]string) []sheetRef {
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var out []sheetRef
	idx := 0
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		se, ok := tok.(xml.StartElement)
		if !ok || se.Name.Local != "sheet" {
			continue
		}
		idx++
		var name, rid string
		for _, attr := range se.Attr {
			switch attr.Name.Local {
			case "name":
				name = attr.Value
			case "id":
				rid = attr.Value
			}
		}
		target := rels[rid]
		if target == "" {
			target = fmt.Sprintf("xl/worksheets/sheet%d.xml", idx)
		}
		if name == "" {
			name = fmt.Sprintf("Sheet%d", idx)
		}
		out = append(out, sheetRef{Name: name, Path: target})
	}
	return out
}

func colRefToIndex(ref string) int {
	col := 0
	seen := false
	for i := range len(ref) {
		ch := ref[i]
		if ch >= 'A' && ch <= 'Z' {
			col = col*26 + int(ch-'A'+1)
			seen = true
		} else if ch >= 'a' && ch <= 'z' {
			col = col*26 + int(ch-'a'+1)
			seen = true
		} else {
			break
		}
	}
	if !seen {
		return -1
	}
	return col - 1
}

func parseWorksheetXML(name string, raw []byte, shared []string) SheetPreview {
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var rows [][]string
	totalRows := 0
	maxCol := 0
	inRow := false
	inCell := false
	inVal := false
	inInlineT := false
	cellType := ""
	cellCol := 0
	nextCol := 0
	var curVal strings.Builder
	var curRow []string

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch el := tok.(type) {
		case xml.StartElement:
			switch el.Name.Local {
			case "row":
				inRow = true
				totalRows++
				nextCol = 0
				if len(rows) < maxSpreadsheetRows {
					curRow = nil
				}
			case "c":
				if !inRow {
					continue
				}
				inCell = true
				cellType = ""
				cellCol = nextCol
				curVal.Reset()
				for _, attr := range el.Attr {
					if attr.Name.Local == "t" {
						cellType = attr.Value
					} else if attr.Name.Local == "r" {
						if idx := colRefToIndex(attr.Value); idx >= 0 {
							cellCol = idx
						}
					}
				}
				nextCol = cellCol + 1
			case "v":
				if inCell {
					inVal = true
				}
			case "t":
				if inCell && cellType == "inlineStr" {
					inInlineT = true
				}
			}
		case xml.CharData:
			if inVal || inInlineT {
				curVal.Write(el)
			}
		case xml.EndElement:
			switch el.Name.Local {
			case "v":
				inVal = false
			case "t":
				inInlineT = false
			case "c":
				if inCell {
					val := curVal.String()
					switch cellType {
					case "s":
						if idx, err := strconv.Atoi(strings.TrimSpace(val)); err == nil && idx >= 0 && idx < len(shared) {
							val = shared[idx]
						}
					case "b":
						if strings.TrimSpace(val) == "1" {
							val = "TRUE"
						} else if strings.TrimSpace(val) == "0" {
							val = "FALSE"
						}
					}
					if cellCol+1 > maxCol {
						maxCol = cellCol + 1
					}
					if len(rows) < maxSpreadsheetRows && cellCol < maxSpreadsheetCols {
						for len(curRow) <= cellCol {
							curRow = append(curRow, "")
						}
						curRow[cellCol] = val
					}
					inCell = false
				}
			case "row":
				if inRow {
					if len(rows) < maxSpreadsheetRows {
						rows = append(rows, curRow)
					}
					curRow = nil
					inRow = false
				}
			}
		}
	}
	if rows == nil {
		rows = [][]string{}
	}
	return SheetPreview{
		Name:          name,
		Rows:          rows,
		TotalRows:     totalRows,
		TotalCols:     maxCol,
		TruncatedRows: totalRows > maxSpreadsheetRows,
		TruncatedCols: maxCol > maxSpreadsheetCols,
	}
}

/* ------------------------------------------------------------- OLE2/BIFF8 */

var ole2Magic = []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1}

func parseXLS(data []byte) ([]SheetPreview, error) {
	if len(data) < 512 || !bytes.HasPrefix(data, ole2Magic) {
		return nil, errors.New("无法识别的 XLS 二进制文件")
	}
	stream, err := extractOLE2Workbook(data)
	if err != nil {
		return nil, err
	}
	return parseBIFF8(stream)
}

func extractOLE2Workbook(data []byte) ([]byte, error) {
	secShift := binary.LittleEndian.Uint16(data[30:32])
	if secShift < 7 || secShift > 16 {
		return nil, errors.New("无效的 OLE2 扇区大小")
	}
	secSize := 1 << secShift
	dirFirst := int(binary.LittleEndian.Uint32(data[48:52]))
	miniCutoff := int(binary.LittleEndian.Uint32(data[56:60]))
	miniFATFirst := int(binary.LittleEndian.Uint32(data[60:64]))
	miniFATCount := int(binary.LittleEndian.Uint32(data[64:68]))
	difatFirst := int(binary.LittleEndian.Uint32(data[68:72]))
	difatCount := int(binary.LittleEndian.Uint32(data[72:76]))
	maxSec := (len(data) - 512) / secSize
	if maxSec <= 0 {
		return nil, errors.New("OLE2 文件被截断")
	}
	sectorBytes := func(sec int) ([]byte, bool) {
		if sec < 0 || sec >= maxSec {
			return nil, false
		}
		off := 512 + sec*secSize
		return data[off : off+secSize], true
	}

	var fatSectors []int
	for i := range 109 {
		s := int(int32(binary.LittleEndian.Uint32(data[76+i*4 : 80+i*4])))
		if s >= 0 && s < maxSec {
			fatSectors = append(fatSectors, s)
		}
	}
	curDifat := difatFirst
	for i := 0; i < difatCount && curDifat >= 0 && curDifat < maxSec && i < 1024; i++ {
		blk, ok := sectorBytes(curDifat)
		if !ok {
			break
		}
		entries := secSize/4 - 1
		for j := range entries {
			s := int(int32(binary.LittleEndian.Uint32(blk[j*4 : j*4+4])))
			if s >= 0 && s < maxSec {
				fatSectors = append(fatSectors, s)
			}
		}
		curDifat = int(int32(binary.LittleEndian.Uint32(blk[entries*4:])))
	}
	var fat []int32
	for _, s := range fatSectors {
		blk, ok := sectorBytes(s)
		if !ok {
			continue
		}
		for i := 0; i+4 <= len(blk); i += 4 {
			fat = append(fat, int32(binary.LittleEndian.Uint32(blk[i:i+4])))
		}
	}
	readChain := func(start int, limit int) []byte {
		var out bytes.Buffer
		cur := start
		visited := 0
		for cur >= 0 && cur < maxSec && visited < maxSec+1 && out.Len() < limit {
			blk, ok := sectorBytes(cur)
			if !ok {
				break
			}
			out.Write(blk)
			if cur >= len(fat) {
				break
			}
			next := int(fat[cur])
			if next == -2 || next == cur {
				break
			}
			cur = next
			visited++
		}
		b := out.Bytes()
		if len(b) > limit {
			return b[:limit]
		}
		return b
	}

	dirStream := readChain(dirFirst, 2<<20)
	if len(dirStream) < 128 {
		return nil, errors.New("未找到 OLE2 目录流")
	}
	var rootStart, wbStart, wbSize int
	found := false
	for off := 0; off+128 <= len(dirStream); off += 128 {
		ent := dirStream[off : off+128]
		nameLen := int(binary.LittleEndian.Uint16(ent[64:66]))
		if nameLen < 2 || nameLen > 64 {
			continue
		}
		name := decodeUTF16LE(ent[:nameLen-2])
		objType := ent[66]
		startSec := int(int32(binary.LittleEndian.Uint32(ent[116:120])))
		size := int(binary.LittleEndian.Uint32(ent[120:124]))
		if objType == 5 {
			rootStart = startSec
		}
		if strings.EqualFold(name, "Workbook") || strings.EqualFold(name, "Book") {
			wbStart = startSec
			wbSize = size
			found = true
		}
	}
	if !found || wbSize <= 0 {
		return nil, errors.New("未在 XLS 中找到 Workbook 数据流")
	}
	if wbSize > maxSpreadsheetFileBytes {
		wbSize = maxSpreadsheetFileBytes
	}
	if wbSize >= miniCutoff || miniFATCount == 0 {
		return readChain(wbStart, wbSize), nil
	}
	miniFATStream := readChain(miniFATFirst, miniFATCount*secSize)
	var miniFAT []int32
	for i := 0; i+4 <= len(miniFATStream); i += 4 {
		miniFAT = append(miniFAT, int32(binary.LittleEndian.Uint32(miniFATStream[i:i+4])))
	}
	rootStream := readChain(rootStart, maxSpreadsheetFileBytes)
	var out bytes.Buffer
	cur := wbStart
	visited := 0
	for cur >= 0 && cur*64+64 <= len(rootStream) && out.Len() < wbSize && visited < 65536 {
		out.Write(rootStream[cur*64 : cur*64+64])
		if cur >= len(miniFAT) {
			break
		}
		next := int(miniFAT[cur])
		if next == -2 || next == cur {
			break
		}
		cur = next
		visited++
	}
	b := out.Bytes()
	if len(b) > wbSize {
		b = b[:wbSize]
	}
	return b, nil
}

func decodeUTF16LE(b []byte) string {
	n := len(b) / 2
	u := make([]uint16, n)
	for i := range n {
		u[i] = binary.LittleEndian.Uint16(b[i*2 : i*2+2])
	}
	return string(utf16.Decode(u))
}

type biffRecord struct {
	id   uint16
	data []byte
}

func iterBIFFRecords(stream []byte) []biffRecord {
	var recs []biffRecord
	for off := 0; off+4 <= len(stream); {
		id := binary.LittleEndian.Uint16(stream[off : off+2])
		sz := int(binary.LittleEndian.Uint16(stream[off+2 : off+4]))
		off += 4
		if sz < 0 || off+sz > len(stream) {
			break
		}
		recs = append(recs, biffRecord{id: id, data: stream[off : off+sz]})
		off += sz
	}
	return recs
}

func parseBIFF8(stream []byte) ([]SheetPreview, error) {
	recs := iterBIFFRecords(stream)
	if len(recs) == 0 {
		return nil, errors.New("XLS 工作簿为空")
	}
	type sheetMeta struct {
		name   string
		offset int
	}
	var metas []sheetMeta
	var sst []string
	for i := 0; i < len(recs); i++ {
		rec := recs[i]
		switch rec.id {
		case 0x0085: // BOUNDSHEET
			if len(rec.data) >= 8 {
				off := int(binary.LittleEndian.Uint32(rec.data[0:4]))
				if rec.data[5] == 0 { // worksheet
					name := decodeBIFFShortString(rec.data[6:])
					if name == "" {
						name = fmt.Sprintf("Sheet%d", len(metas)+1)
					}
					metas = append(metas, sheetMeta{name: name, offset: off})
				}
			}
		case 0x00FC: // SST (+ following CONTINUE 0x003C)
			chunks := [][]byte{rec.data}
			for i+1 < len(recs) && recs[i+1].id == 0x003C {
				i++
				chunks = append(chunks, recs[i].data)
			}
			sst = parseBIFF8SST(chunks)
		}
	}
	if len(metas) == 0 {
		return nil, errors.New("未在 XLS 中找到工作表")
	}
	if len(metas) > maxSpreadsheetSheets {
		metas = metas[:maxSpreadsheetSheets]
	}

	sheets := make([]SheetPreview, 0, len(metas))
	for _, meta := range metas {
		if meta.offset < 0 || meta.offset >= len(stream) {
			continue
		}
		sub := iterBIFFRecords(stream[meta.offset:])
		rowMap := map[int][]string{}
		maxRow := 0
		maxCol := 0
		setCell := func(row, col int, val string) {
			if row < 0 || col < 0 {
				return
			}
			if row+1 > maxRow {
				maxRow = row + 1
			}
			if col+1 > maxCol {
				maxCol = col + 1
			}
			if row >= maxSpreadsheetRows || col >= maxSpreadsheetCols {
				return
			}
			r := rowMap[row]
			for len(r) <= col {
				r = append(r, "")
			}
			r[col] = val
			rowMap[row] = r
		}
		for idx, rec := range sub {
			if idx > 0 && rec.id == 0x000A { // EOF
				break
			}
			switch rec.id {
			case 0x00FD: // LABELSST
				if len(rec.data) >= 10 {
					r := int(binary.LittleEndian.Uint16(rec.data[0:2]))
					c := int(binary.LittleEndian.Uint16(rec.data[2:4]))
					sIdx := int(binary.LittleEndian.Uint32(rec.data[6:10]))
					if sIdx >= 0 && sIdx < len(sst) {
						setCell(r, c, sst[sIdx])
					}
				}
			case 0x0204: // LABEL
				if len(rec.data) >= 8 {
					r := int(binary.LittleEndian.Uint16(rec.data[0:2]))
					c := int(binary.LittleEndian.Uint16(rec.data[2:4]))
					setCell(r, c, decodeBIFFUnicodeString(rec.data[6:]))
				}
			case 0x0203: // NUMBER
				if len(rec.data) >= 14 {
					r := int(binary.LittleEndian.Uint16(rec.data[0:2]))
					c := int(binary.LittleEndian.Uint16(rec.data[2:4]))
					v := math.Float64frombits(binary.LittleEndian.Uint64(rec.data[6:14]))
					setCell(r, c, formatExcelNumber(v))
				}
			case 0x027E: // RK
				if len(rec.data) >= 10 {
					r := int(binary.LittleEndian.Uint16(rec.data[0:2]))
					c := int(binary.LittleEndian.Uint16(rec.data[2:4]))
					v := decodeRK(binary.LittleEndian.Uint32(rec.data[6:10]))
					setCell(r, c, formatExcelNumber(v))
				}
			case 0x00BD: // MULRK
				if len(rec.data) >= 12 {
					r := int(binary.LittleEndian.Uint16(rec.data[0:2]))
					firstCol := int(binary.LittleEndian.Uint16(rec.data[2:4]))
					pos := 4
					col := firstCol
					for pos+6 <= len(rec.data)-2 {
						v := decodeRK(binary.LittleEndian.Uint32(rec.data[pos+2 : pos+6]))
						setCell(r, col, formatExcelNumber(v))
						pos += 6
						col++
					}
				}
			case 0x0006: // FORMULA cached numeric value
				if len(rec.data) >= 14 && !(rec.data[12] == 0xFF && rec.data[13] == 0xFF) {
					r := int(binary.LittleEndian.Uint16(rec.data[0:2]))
					c := int(binary.LittleEndian.Uint16(rec.data[2:4]))
					v := math.Float64frombits(binary.LittleEndian.Uint64(rec.data[6:14]))
					setCell(r, c, formatExcelNumber(v))
				}
			}
		}
		displayRows := min(maxRow, maxSpreadsheetRows)
		rows := make([][]string, displayRows)
		for i := range displayRows {
			rows[i] = rowMap[i]
		}
		sheets = append(sheets, SheetPreview{
			Name:          meta.name,
			Rows:          rows,
			TotalRows:     maxRow,
			TotalCols:     maxCol,
			TruncatedRows: maxRow > maxSpreadsheetRows,
			TruncatedCols: maxCol > maxSpreadsheetCols,
		})
	}
	if len(sheets) == 0 {
		return nil, errors.New("无法解析 XLS 工作表内容")
	}
	return sheets, nil
}

func decodeRK(rk uint32) float64 {
	var v float64
	if rk&2 != 0 {
		v = float64(int32(rk) >> 2)
	} else {
		v = math.Float64frombits(uint64(rk&0xFFFFFFFC) << 32)
	}
	if rk&1 != 0 {
		v /= 100
	}
	return v
}

func formatExcelNumber(v float64) string {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return ""
	}
	return strconv.FormatFloat(v, 'f', -1, 64)
}

func decodeBIFFShortString(b []byte) string {
	if len(b) < 2 {
		return ""
	}
	charLen := int(b[0])
	flags := b[1]
	b = b[2:]
	if flags&1 != 0 {
		if len(b) < charLen*2 {
			charLen = len(b) / 2
		}
		return decodeUTF16LE(b[:charLen*2])
	}
	if len(b) < charLen {
		charLen = len(b)
	}
	return string(b[:charLen])
}

func decodeBIFFUnicodeString(b []byte) string {
	if len(b) < 3 {
		return ""
	}
	charLen := int(binary.LittleEndian.Uint16(b[0:2]))
	flags := b[2]
	pos := 3
	if flags&0x08 != 0 {
		pos += 2
	}
	if flags&0x04 != 0 {
		pos += 4
	}
	if pos >= len(b) {
		return ""
	}
	if flags&1 != 0 {
		n := min(charLen*2, len(b)-pos)
		return decodeUTF16LE(b[pos : pos+n])
	}
	n := min(charLen, len(b)-pos)
	return string(b[pos : pos+n])
}

func parseBIFF8SST(chunks [][]byte) []string {
	if len(chunks) == 0 || len(chunks[0]) < 8 {
		return nil
	}
	uniqueCount := int(binary.LittleEndian.Uint32(chunks[0][4:8]))
	if uniqueCount <= 0 || uniqueCount > 200000 {
		return nil
	}
	chunkIdx := 0
	pos := 8
	needByte := func() (byte, bool) {
		for chunkIdx < len(chunks) && pos >= len(chunks[chunkIdx]) {
			chunkIdx++
			pos = 0
		}
		if chunkIdx >= len(chunks) {
			return 0, false
		}
		v := chunks[chunkIdx][pos]
		pos++
		return v, true
	}
	readN := func(n int) ([]byte, bool) {
		out := make([]byte, 0, n)
		for len(out) < n {
			for chunkIdx < len(chunks) && pos >= len(chunks[chunkIdx]) {
				chunkIdx++
				pos = 0
			}
			if chunkIdx >= len(chunks) {
				return out, false
			}
			take := min(n-len(out), len(chunks[chunkIdx])-pos)
			out = append(out, chunks[chunkIdx][pos:pos+take]...)
			pos += take
		}
		return out, true
	}

	out := make([]string, 0, uniqueCount)
	for range uniqueCount {
		hdr, ok := readN(3)
		if !ok {
			break
		}
		charLen := int(binary.LittleEndian.Uint16(hdr[0:2]))
		flags := hdr[2]
		wide := flags&1 != 0
		richRuns := 0
		extSize := 0
		if flags&0x08 != 0 {
			if rb, ok := readN(2); ok {
				richRuns = int(binary.LittleEndian.Uint16(rb))
			}
		}
		if flags&0x04 != 0 {
			if eb, ok := readN(4); ok {
				extSize = int(binary.LittleEndian.Uint32(eb))
			}
		}
		var sb strings.Builder
		remaining := charLen
		for remaining > 0 {
			if chunkIdx < len(chunks) && pos >= len(chunks[chunkIdx]) {
				chunkIdx++
				pos = 0
				if chunkIdx >= len(chunks) {
					break
				}
				contFlag, ok := needByte()
				if !ok {
					break
				}
				wide = contFlag&1 != 0
			}
			avail := len(chunks[chunkIdx]) - pos
			if wide {
				takeChars := min(remaining, avail/2)
				if takeChars == 0 {
					break
				}
				sb.WriteString(decodeUTF16LE(chunks[chunkIdx][pos : pos+takeChars*2]))
				pos += takeChars * 2
				remaining -= takeChars
			} else {
				takeChars := min(remaining, avail)
				sb.Write(chunks[chunkIdx][pos : pos+takeChars])
				pos += takeChars
				remaining -= takeChars
			}
		}
		_, _ = readN(richRuns*4 + extSize)
		out = append(out, sb.String())
	}
	return out
}
