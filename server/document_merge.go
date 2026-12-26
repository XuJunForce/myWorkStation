package main

import (
	"reflect"
	"slices"
	"strings"
)

type documentEdit[T any] struct {
	start, end int
	insert     []T
}

// Strip identical edges first. Bound the remaining diff so a large rewrite
// cannot block the library while computing an edit script.
func documentEdits[T any](base, next []T, equal, match func(T, T) bool) []documentEdit[T] {
	start, end, nextEnd := 0, len(base), len(next)
	for start < end && start < nextEnd && equal(base[start], next[start]) {
		start++
	}
	for end > start && nextEnd > start && equal(base[end-1], next[nextEnd-1]) {
		end--
		nextEnd--
	}
	n, m := end-start, nextEnd-start
	if n == 0 && m == 0 {
		return nil
	}
	if n == 0 || m == 0 || n > 250_000/m {
		return []documentEdit[T]{{start, end, next[start:nextEnd]}}
	}
	stride := m + 1
	lcs := make([]int, (n+1)*stride)
	for i := n - 1; i >= 0; i-- {
		for j := m - 1; j >= 0; j-- {
			at := i*stride + j
			if match(base[start+i], next[start+j]) {
				lcs[at] = 1 + lcs[at+stride+1]
			} else {
				lcs[at] = max(lcs[at+stride], lcs[at+1])
			}
		}
	}
	var edits []documentEdit[T]
	for i, j := 0, 0; i < n || j < m; {
		if i < n && j < m && match(base[start+i], next[start+j]) {
			if !equal(base[start+i], next[start+j]) {
				edits = append(edits, documentEdit[T]{start + i, start + i + 1, next[start+j : start+j+1]})
			}
			i++
			j++
			continue
		}
		from, insert := i, j
		for i < n || j < m {
			if i < n && j < m && match(base[start+i], next[start+j]) {
				break
			}
			if i < n && (j == m || lcs[(i+1)*stride+j] >= lcs[i*stride+j+1]) {
				i++
			} else {
				j++
			}
		}
		edits = append(edits, documentEdit[T]{start + from, start + i, next[start+insert : start+j]})
	}
	return edits
}

func mergeDocumentSequence[T any](base, head, draft []T, equal, match func(T, T) bool, merge func(T, T, T) (T, bool)) ([]T, bool) {
	left, right := documentEdits(base, head, equal, match), documentEdits(base, draft, equal, match)
	if merge != nil {
		// Adjacent changed nodes can each be merged against their own base node.
		left, right = splitDocumentReplacements(left), splitDocumentReplacements(right)
	}
	out := make([]T, 0, len(head))
	pos := 0
	appendEdit := func(edit documentEdit[T]) {
		out = append(out, base[pos:edit.start]...)
		out = append(out, edit.insert...)
		pos = edit.end
	}
	for len(left) > 0 && len(right) > 0 {
		a, b := left[0], right[0]
		switch {
		case a.start == b.start && a.end == b.end:
			if !slices.EqualFunc(a.insert, b.insert, equal) {
				switch {
				case a.start == a.end:
					a.insert = slices.Concat(a.insert, b.insert)
				case merge != nil && a.end-a.start == 1 && len(a.insert) == 1 && len(b.insert) == 1:
					value, ok := merge(base[a.start], a.insert[0], b.insert[0])
					if !ok {
						return nil, false
					}
					a.insert = []T{value}
				default:
					return nil, false
				}
			}
			appendEdit(a)
			left, right = left[1:], right[1:]
		case a.end <= b.start:
			appendEdit(a)
			left = left[1:]
		case b.end <= a.start:
			appendEdit(b)
			right = right[1:]
		default:
			return nil, false
		}
	}
	for _, edit := range slices.Concat(left, right) {
		appendEdit(edit)
	}
	return append(out, base[pos:]...), true
}

func splitDocumentReplacements[T any](edits []documentEdit[T]) []documentEdit[T] {
	var split []documentEdit[T]
	for _, edit := range edits {
		if n := edit.end - edit.start; n > 1 && n == len(edit.insert) {
			for i := range n {
				split = append(split, documentEdit[T]{edit.start + i, edit.start + i + 1, edit.insert[i : i+1]})
			}
		} else {
			split = append(split, edit)
		}
	}
	return split
}

func mergeDocumentString(base, head, draft string) (string, bool) {
	equal := func(a, b rune) bool { return a == b }
	merged, ok := mergeDocumentSequence([]rune(base), []rune(head), []rune(draft), equal, equal, nil)
	return string(merged), ok
}

func matchDocumentNodes(a, b any) bool {
	left, lOK := a.(map[string]any)
	right, rOK := b.(map[string]any)
	leftType, _ := left["type"].(string)
	rightType, _ := right["type"].(string)
	if lOK && rOK && leftType != "" && leftType == rightType {
		lAttrs, _ := left["attrs"].(map[string]any)
		rAttrs, _ := right["attrs"].(map[string]any)
		lID, _ := lAttrs["blockUid"].(string)
		rID, _ := rAttrs["blockUid"].(string)
		if lID != "" && rID != "" {
			return lID == rID
		}
		// Old paragraphs may only differ by editor-generated attributes.
		if leftType == "paragraph" {
			return reflect.DeepEqual(left["content"], right["content"])
		}
	}
	return reflect.DeepEqual(a, b)
}

type missingDocumentValue struct{}

func documentValue(object map[string]any, key string) any {
	if value, ok := object[key]; ok {
		return value
	}
	return missingDocumentValue{}
}

func mergeDocumentValue(base, head, draft any, text bool) (any, bool) {
	switch {
	case reflect.DeepEqual(base, draft), reflect.DeepEqual(head, draft):
		return head, true
	case reflect.DeepEqual(base, head):
		return draft, true
	}
	switch b := base.(type) {
	case string:
		h, hOK := head.(string)
		d, dOK := draft.(string)
		if text && hOK && dOK {
			return mergeDocumentString(b, h, d)
		}
	case []any:
		h, hOK := head.([]any)
		d, dOK := draft.([]any)
		if hOK && dOK {
			return mergeDocumentSequence(b, h, d, reflect.DeepEqual, matchDocumentNodes, func(b, h, d any) (any, bool) {
				return mergeDocumentValue(b, h, d, false)
			})
		}
	case map[string]any:
		h, hOK := head.(map[string]any)
		d, dOK := draft.(map[string]any)
		if !hOK || !dOK || !reflect.DeepEqual(b["type"], h["type"]) || !reflect.DeepEqual(b["type"], d["type"]) {
			return nil, false
		}
		keys := make(map[string]bool, len(b)+len(h)+len(d))
		for _, object := range []map[string]any{b, h, d} {
			for key := range object {
				keys[key] = true
			}
		}
		out := make(map[string]any, len(keys))
		for key := range keys {
			baseValue, currentValue, draftValue := documentValue(b, key), documentValue(h, key), documentValue(d, key)
			_, missing := baseValue.(missingDocumentValue)
			if key == "attrs" && (missing || baseValue == nil) {
				if _, headHasAttrs := currentValue.(map[string]any); headHasAttrs {
					if _, draftHasAttrs := draftValue.(map[string]any); draftHasAttrs {
						baseValue = map[string]any{}
					}
				}
			}
			if key == "blockUid" && (missing || baseValue == nil) {
				// The editor assigns a random ID on first use of an older block.
				// Retain the identity already assigned by the committed edit.
				if uid, hasUID := currentValue.(string); hasUID && uid != "" {
					out[key] = uid
					continue
				}
			}
			value, ok := mergeDocumentValue(baseValue, currentValue, draftValue, key == "text" && b["type"] == "text")
			if !ok {
				return nil, false
			}
			if key == "content" {
				if children, isArray := value.([]any); isArray {
					value = slices.DeleteFunc(slices.Clone(children), func(child any) bool {
						node, _ := child.(map[string]any)
						return node["type"] == "text" && node["text"] == ""
					})
				}
			}
			if _, missing := value.(missingDocumentValue); !missing {
				out[key] = value
			}
		}
		if !validMergedChildren(out, h, d) {
			return nil, false
		}
		return out, true
	}
	return nil, false
}

func validMergedChildren(node, head, draft map[string]any) bool {
	children, _ := node["content"].([]any)
	switch node["type"] {
	case "doc", "blockquote", "bulletList", "orderedList", "listItem", "taskList", "taskItem", "callout", "column", "tableRow", "tableCell", "tableHeader":
		return len(children) > 0
	case "sourceNest":
		if len(children) < 2 {
			return false
		}
		heading, _ := children[0].(map[string]any)
		return heading["type"] == "paragraph" || heading["type"] == "heading"
	case "columns":
		return len(children) >= 2 && len(children) <= 10
	case "table":
		// Concurrent edits to cells are mergeable. A newly combined table
		// geometry can cross row/column spans and needs the table editor.
		shape := documentTableShape(node)
		return len(shape) > 0 && (reflect.DeepEqual(shape, documentTableShape(head)) || reflect.DeepEqual(shape, documentTableShape(draft)))
	default:
		return true
	}
}

func documentTableShape(table map[string]any) [][][2]float64 {
	rows, _ := table["content"].([]any)
	shape := make([][][2]float64, len(rows))
	for i, rawRow := range rows {
		row, _ := rawRow.(map[string]any)
		cells, _ := row["content"].([]any)
		shape[i] = make([][2]float64, len(cells))
		for j, rawCell := range cells {
			cell, _ := rawCell.(map[string]any)
			attrs, _ := cell["attrs"].(map[string]any)
			colspan, _ := attrs["colspan"].(float64)
			rowspan, _ := attrs["rowspan"].(float64)
			shape[i][j] = [2]float64{max(1, colspan), max(1, rowspan)}
		}
	}
	return shape
}

// Match Editor.getText for the node types supported by the writing editor.
// The caller uses this only when all three inputs already match the projection,
// so legacy clients can still store their own plain-text representation.
func documentPlainText(value any) (string, bool) {
	root, _ := value.(map[string]any)
	if root["type"] != "doc" {
		return "", false
	}
	var text strings.Builder
	var visit func(any, bool) bool
	visit = func(raw any, first bool) bool {
		node, _ := raw.(map[string]any)
		switch node["type"] {
		case "text":
			value, _ := node["text"].(string)
			text.WriteString(value)
			return true
		case "hardBreak":
			text.WriteByte('\n')
			return true
		case "equation":
			attrs, _ := node["attrs"].(map[string]any)
			latex, _ := attrs["latex"].(string)
			text.WriteString(latex)
			return true
		case "docLink":
			return true
		case "paragraph", "heading", "blockquote", "codeBlock", "horizontalRule", "bulletList", "orderedList", "listItem", "taskList", "taskItem", "table", "tableRow", "tableCell", "tableHeader", "callout", "columns", "column", "sourceNest", "attachment", "localVideo", "image", "countdown":
			if !first {
				text.WriteString("\n\n")
			}
		default:
			return false
		}
		children, _ := node["content"].([]any)
		for _, child := range children {
			if !visit(child, false) {
				return false
			}
		}
		return true
	}
	children, _ := root["content"].([]any)
	for i, child := range children {
		if !visit(child, i == 0) {
			return "", false
		}
	}
	return text.String(), true
}
