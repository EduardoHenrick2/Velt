// server/internal/avatar/security_test.go
//
// T32: hostile uploads. Polyglots, decompression bombs, headers that lie and
// oversized GIF frames are refused or neutralized, never served as is.
package avatar

import (
	"bytes"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"runtime"
	"testing"
)

// pngChunk builds one PNG chunk with its CRC.
func pngChunk(typ string, data []byte) []byte {
	var out bytes.Buffer
	_ = binary.Write(&out, binary.BigEndian, uint32(len(data)))
	out.WriteString(typ)
	out.Write(data)
	_ = binary.Write(&out, binary.BigEndian, crc32.ChecksumIEEE(append([]byte(typ), data...)))
	return out.Bytes()
}

// setPNGSize rewrites the IHDR width and height of a PNG (and its CRC).
func setPNGSize(t *testing.T, data []byte, w, h uint32) []byte {
	t.Helper()
	out := append([]byte{}, data...)
	if string(out[12:16]) != "IHDR" {
		t.Fatal("test setup: IHDR is not the first chunk")
	}
	binary.BigEndian.PutUint32(out[16:20], w)
	binary.BigEndian.PutUint32(out[20:24], h)
	binary.BigEndian.PutUint32(out[29:33], crc32.ChecksumIEEE(out[12:29]))
	return out
}

func TestMaxDimensionIs2048(t *testing.T) {
	if MaxDimension != 2048 {
		t.Fatalf("MaxDimension = %d, want 2048", MaxDimension)
	}
	if _, err := Process(encodePNG(t, image.NewGray(image.Rect(0, 0, 2048, 2048)))); err != nil {
		t.Fatalf("2048x2048 must pass: %v", err)
	}
	for _, r := range []image.Rectangle{image.Rect(0, 0, 2049, 1), image.Rect(0, 0, 1, 2049)} {
		if _, err := Process(encodePNG(t, image.NewGray(r))); !errors.Is(err, ErrInvalid) {
			t.Fatalf("%v: err = %v, want ErrInvalid", r.Size(), err)
		}
	}
}

// A real image with HTML, script or a ZIP appended after its end is accepted
// only as an image: nothing after the image survives the re-encoding.
func TestPolyglotTailIsDropped(t *testing.T) {
	tail := []byte("<html><script>alert(document.cookie)</script></html>PK\x03\x04polyglot.zip")
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, solid(32, 32, color.RGBA{9, 9, 9, 255}), nil); err != nil {
		t.Fatal(err)
	}
	for name, img := range map[string][]byte{
		"png+html+zip":  encodePNG(t, solid(32, 32, color.White)),
		"jpeg+html+zip": jpg.Bytes(),
	} {
		out, err := Process(append(append([]byte{}, img...), tail...))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		for _, marker := range []string{"<script", "<html", "PK\x03\x04", "polyglot"} {
			if bytes.Contains(out, []byte(marker)) {
				t.Fatalf("%s: stored image still contains %q", name, marker)
			}
		}
		if _, err := jpeg.Decode(bytes.NewReader(out)); err != nil {
			t.Fatalf("%s: output is not a JPEG: %v", name, err)
		}
	}
}

// A tiny PNG declaring 20000x20000 is refused from the header alone, without
// allocating the bitmap (~400 MB if it were decoded).
func TestDecompressionBombIsRefusedBeforeDecoding(t *testing.T) {
	ihdr := make([]byte, 13)
	binary.BigEndian.PutUint32(ihdr[0:4], 20000)
	binary.BigEndian.PutUint32(ihdr[4:8], 20000)
	ihdr[8] = 8 // bit depth; color type 0 (gray)
	pngMagic := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	bomb := append([]byte{}, pngMagic...)
	bomb = append(bomb, pngChunk("IHDR", ihdr)...)
	bomb = append(bomb, pngChunk("IDAT", []byte{0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01})...)
	bomb = append(bomb, pngChunk("IEND", nil)...)

	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	_, err := Process(bomb)
	runtime.ReadMemStats(&after)
	if !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v, want ErrInvalid", err)
	}
	if grew := after.TotalAlloc - before.TotalAlloc; grew > 8<<20 {
		t.Fatalf("refusing the bomb allocated %d bytes", grew)
	}
}

// Headers that lie about the size: the decoder finds too much or too little
// pixel data, and the answer is ErrInvalid, never a panic.
func TestHeaderLyingAboutTheSize(t *testing.T) {
	orig := encodePNG(t, image.NewGray(image.Rect(0, 0, 100, 100)))
	for name, data := range map[string][]byte{
		"declares smaller (too much data)": setPNGSize(t, orig, 10, 10),
		"declares larger (not enough)":     setPNGSize(t, orig, 200, 200),
	} {
		if _, err := Process(data); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: err = %v, want ErrInvalid", name, err)
		}
	}
}

// A JPEG whose frame header (SOF0) declares 65535x65535 is refused.
func TestJPEGDeclaringHugeSizeIsRefused(t *testing.T) {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, solid(16, 16, color.White), nil); err != nil {
		t.Fatal(err)
	}
	data := buf.Bytes()
	sof := bytes.Index(data, []byte{0xff, 0xc0})
	if sof < 0 {
		t.Fatal("test setup: no SOF0")
	}
	binary.BigEndian.PutUint16(data[sof+5:sof+7], 0xffff) // height
	binary.BigEndian.PutUint16(data[sof+7:sof+9], 0xffff) // width
	if _, err := Process(data); !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v, want ErrInvalid", err)
	}
}

// A GIF whose logical screen says 10x10 but whose frame is 3000 wide passes
// DecodeConfig; the decoded frame must still be refused.
func TestGIFFrameLargerThanTheScreenIsRefused(t *testing.T) {
	frame := image.NewPaletted(image.Rect(0, 0, 3000, 1), color.Palette{color.Black, color.White})
	var buf bytes.Buffer
	if err := gif.Encode(&buf, frame, nil); err != nil {
		t.Fatal(err)
	}
	data := buf.Bytes()
	binary.LittleEndian.PutUint16(data[6:8], 10)  // logical screen width
	binary.LittleEndian.PutUint16(data[8:10], 10) // logical screen height
	cfg, err := gif.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width != 10 {
		t.Fatalf("test setup: config %+v %v", cfg, err)
	}
	if _, err := Process(data); !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v, want ErrInvalid", err)
	}
}

// An animated GIF is reduced to its first frame; the rest is not used.
func TestAnimatedGIFUsesTheFirstFrameOnly(t *testing.T) {
	pal := color.Palette{color.RGBA{255, 0, 0, 255}, color.RGBA{0, 0, 255, 255}}
	anim := &gif.GIF{}
	for i := 0; i < 200; i++ {
		f := image.NewPaletted(image.Rect(0, 0, 64, 64), pal)
		if i > 0 {
			for j := range f.Pix {
				f.Pix[j] = 1 // blue after the first frame
			}
		}
		anim.Image = append(anim.Image, f)
		anim.Delay = append(anim.Delay, 1)
	}
	var buf bytes.Buffer
	if err := gif.EncodeAll(&buf, anim); err != nil {
		t.Fatal(err)
	}
	out, err := Process(buf.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	img, _ := jpeg.Decode(bytes.NewReader(out))
	r, _, b, _ := img.At(128, 128).RGBA()
	if r>>8 < 200 || b>>8 > 60 {
		t.Fatalf("pixel = (%d,_,%d), want the red first frame", r>>8, b>>8)
	}
}

// Content that claims to be an image by name or type but is HTML is refused
// by its bytes.
func TestHTMLDisguisedAsImageIsUnsupported(t *testing.T) {
	for _, data := range [][]byte{
		[]byte("<!doctype html><script>alert(1)</script>"),
		[]byte("\xef\xbb\xbf<svg onload=alert(1)>"),
		[]byte("GIF8"), // truncated signature
	} {
		if _, err := Process(data); !errors.Is(err, ErrUnsupported) {
			t.Errorf("%q: err = %v, want ErrUnsupported", data, err)
		}
	}
}
