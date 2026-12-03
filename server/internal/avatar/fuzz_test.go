// server/internal/avatar/fuzz_test.go
//
// T32: Process must never panic and must only return its documented errors.
// `go test` runs the seed corpus below; the long run is manual:
//
//	go test ./internal/avatar -run '^$' -fuzz FuzzProcess -fuzztime 5m
package avatar

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"testing"
)

func FuzzProcess(f *testing.F) {
	small := image.NewRGBA(image.Rect(0, 0, 3, 2))
	small.Set(1, 1, color.RGBA{1, 2, 3, 255})

	var p, j, g bytes.Buffer
	_ = png.Encode(&p, small)
	_ = jpeg.Encode(&j, small, nil)
	_ = gif.Encode(&g, small, nil)
	for _, seed := range [][]byte{
		p.Bytes(), j.Bytes(), g.Bytes(),
		p.Bytes()[:len(p.Bytes())/2],
		append(append([]byte{}, p.Bytes()...), []byte("<script>")...),
		[]byte("RIFF\x24\x00\x00\x00WEBPVP8 "),
		{0xff, 0xd8, 0xff},
		[]byte("GIF89a"),
		nil,
	} {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, data []byte) {
		if len(data) > 1<<20 {
			t.Skip("inputs above 1 MB only slow the fuzzer down")
		}
		out, err := Process(data)
		if err != nil {
			if !errors.Is(err, ErrUnsupported) && !errors.Is(err, ErrInvalid) {
				t.Fatalf("undocumented error: %v", err)
			}
			return
		}
		img, decErr := jpeg.Decode(bytes.NewReader(out))
		if decErr != nil {
			t.Fatalf("accepted input produced a non-JPEG: %v", decErr)
		}
		if b := img.Bounds(); b.Dx() != Size || b.Dy() != Size {
			t.Fatalf("output is %dx%d", b.Dx(), b.Dy())
		}
	})
}
