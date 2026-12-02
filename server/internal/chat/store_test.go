// server/internal/chat/store_test.go
//
// Pure rules (no database): content validation, ids and cursors. The queries
// are covered by integration_test.go, which needs PostgreSQL.
package chat

import (
	"encoding/base64"
	"strings"
	"testing"
	"time"
)

func TestNormalizeContent(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
		ok   bool
	}{
		{"plain", "olá, mundo", "olá, mundo", true},
		{"trims the edges", "  \n oi \t ", "oi", true},
		{"keeps inner newlines and markdown", "**a**\n`b`", "**a**\n`b`", true},
		{"empty", "", "", false},
		{"only spaces", " \n\t ", "", false},
		{"NUL cannot be stored", "a\x00b", "", false},
		{"invalid UTF-8", "a\xffb", "", false},
		{"exactly the limit", strings.Repeat("a", MaxContentLength), strings.Repeat("a", MaxContentLength), true},
		{"over the limit", strings.Repeat("a", MaxContentLength+1), "", false},
		{"limit counts characters, not bytes", strings.Repeat("é", MaxContentLength), strings.Repeat("é", MaxContentLength), true},
		{"emoji count as one", strings.Repeat("😀", MaxContentLength), strings.Repeat("😀", MaxContentLength), true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := NormalizeContent(tc.in)
			if (err == nil) != tc.ok {
				t.Fatalf("err = %v, want ok=%t", err, tc.ok)
			}
			if tc.ok && got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestNormalizeIDLowercasesAndRejectsGarbage(t *testing.T) {
	got, ok := NormalizeID("ABCDEF12-1111-2222-3333-444444444444")
	if !ok || got != "abcdef12-1111-2222-3333-444444444444" {
		t.Fatalf("got %q, %t", got, ok)
	}
	for _, bad := range []string{"", "nope", "1111111-1111-1111-1111-111111111111", "g1111111-1111-1111-1111-111111111111", chanA + "0", "1111111111111111111111111111111111111"} {
		if _, ok := NormalizeID(bad); ok {
			t.Errorf("NormalizeID(%q) accepted", bad)
		}
	}
}

func TestCursorRoundTripKeepsMicrosecondPrecision(t *testing.T) {
	at := time.Date(2025, 1, 31, 14, 3, 9, 123456000, time.UTC)
	gotAt, gotID, err := DecodeCursor(EncodeCursor(at, chanA))
	if err != nil {
		t.Fatal(err)
	}
	if !gotAt.Equal(at) || gotID != chanA {
		t.Fatalf("round trip: %v %s", gotAt, gotID)
	}
}

func TestDecodeCursorRejectsBadValues(t *testing.T) {
	enc := func(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }
	for name, bad := range map[string]string{
		"not base64":       "***",
		"no separator":     enc("123"),
		"bad number":       enc("abc." + chanA),
		"negative":         enc("-1." + chanA),
		"beyond year 9999": enc("253402300800000000." + chanA),
		"bad id":           enc("123.nope"),
		"empty":            "",
	} {
		if _, _, err := DecodeCursor(bad); err != ErrInvalidCursor {
			t.Errorf("%s: err = %v, want ErrInvalidCursor", name, err)
		}
	}
}
