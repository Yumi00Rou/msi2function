package exporter

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strconv"
	"strings"
)

// YAML converts a JSON document to block-style YAML, keeping the key order
// of the JSON. It covers what params.yaml needs (objects, arrays, strings,
// numbers, booleans, null); strings are quoted whenever plain style could be
// misread (empty, leading/trailing space, YAML indicators, numbers, true/no…).
func YAML(doc []byte) ([]byte, error) {
	dec := json.NewDecoder(bytes.NewReader(doc))
	dec.UseNumber()
	v, err := readValue(dec)
	if err != nil {
		return nil, err
	}
	var b strings.Builder
	writeYAML(&b, v, 0, false)
	out := b.String()
	if !strings.HasSuffix(out, "\n") {
		out += "\n"
	}
	return []byte(out), nil
}

// MarshalYAML is YAML(json.Marshal(v)).
func MarshalYAML(v any) ([]byte, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	return YAML(b)
}

type kv struct {
	k string
	v any
}
type object []kv

func readValue(dec *json.Decoder) (any, error) {
	tok, err := dec.Token()
	if err != nil {
		if err == io.EOF {
			return nil, fmt.Errorf("yaml: empty document")
		}
		return nil, err
	}
	switch t := tok.(type) {
	case json.Delim:
		switch t {
		case '{':
			o := object{}
			for dec.More() {
				kt, err := dec.Token()
				if err != nil {
					return nil, err
				}
				val, err := readValue(dec)
				if err != nil {
					return nil, err
				}
				o = append(o, kv{kt.(string), val})
			}
			_, err := dec.Token()
			return o, err
		case '[':
			a := []any{}
			for dec.More() {
				val, err := readValue(dec)
				if err != nil {
					return nil, err
				}
				a = append(a, val)
			}
			_, err := dec.Token()
			return a, err
		}
		return nil, fmt.Errorf("yaml: unexpected %v", t)
	default:
		return t, nil
	}
}

func scalar(v any) string {
	switch x := v.(type) {
	case nil:
		return "null"
	case bool:
		return strconv.FormatBool(x)
	case json.Number:
		return x.String()
	case string:
		return yamlString(x)
	}
	return fmt.Sprint(v)
}

var yamlWords = map[string]bool{
	"true": true, "false": true, "yes": true, "no": true, "on": true, "off": true,
	"null": true, "~": true, "y": true, "n": true,
}

func yamlString(s string) string {
	plain := s != "" && s == strings.TrimSpace(s) && !yamlWords[strings.ToLower(s)] &&
		!strings.ContainsAny(s, ":#{}[],&*!|>'\"%@`\n\r\t\\") && !strings.ContainsAny(s[:1], "-?") &&
		!looksNumeric(s)
	if plain {
		return s
	}
	b, _ := json.Marshal(s) // a JSON string is a valid YAML double-quoted scalar
	return strings.NewReplacer(`<`, "<", `>`, ">", `&`, "&").Replace(string(b))
}

func looksNumeric(s string) bool {
	if _, err := strconv.ParseFloat(s, 64); err == nil {
		return true
	}
	l := strings.ToLower(s)
	return l == ".inf" || l == "-.inf" || l == ".nan" || strings.HasPrefix(l, "0x") || strings.HasPrefix(l, "0o")
}

func writeYAML(b *strings.Builder, v any, indent int, inList bool) {
	pad := strings.Repeat("  ", indent)
	switch x := v.(type) {
	case object:
		if len(x) == 0 {
			b.WriteString("{}\n")
			return
		}
		for i, e := range x {
			if !(inList && i == 0) {
				b.WriteString(pad)
			}
			b.WriteString(yamlString(e.k) + ":")
			writeChild(b, e.v, indent)
		}
	case []any:
		if len(x) == 0 {
			b.WriteString("[]\n")
			return
		}
		for i, e := range x {
			if !(inList && i == 0) {
				b.WriteString(pad)
			}
			b.WriteString("- ")
			switch c := e.(type) {
			case object:
				if len(c) == 0 {
					b.WriteString("{}\n")
				} else {
					writeYAML(b, c, indent+1, true)
				}
			case []any:
				if len(c) == 0 {
					b.WriteString("[]\n")
				} else {
					writeYAML(b, c, indent+1, true)
				}
			default:
				b.WriteString(scalar(c) + "\n")
			}
		}
	default:
		b.WriteString(pad + scalar(x) + "\n")
	}
}

func writeChild(b *strings.Builder, v any, indent int) {
	switch c := v.(type) {
	case object:
		if len(c) == 0 {
			b.WriteString(" {}\n")
			return
		}
		b.WriteString("\n")
		writeYAML(b, c, indent+1, false)
	case []any:
		if len(c) == 0 {
			b.WriteString(" []\n")
			return
		}
		b.WriteString("\n")
		writeYAML(b, c, indent+1, false)
	default:
		b.WriteString(" " + scalar(c) + "\n")
	}
}
