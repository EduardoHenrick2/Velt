// server/internal/avatar/avatar_test.go
package avatar

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"
)

func encodePNG(t *testing.T, img image.Image) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func solid(w, h int, c color.Color) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	return img
}

// near reports whether two 8-bit channels differ by at most tol (JPEG is lossy).
func near(a, b uint8, tol int) bool {
	d := int(a) - int(b)
	return d >= -tol && d <= tol
}

func TestSniff(t *testing.T) {
	cases := []struct {
		name string
		data []byte
		want string
		err  error
	}{
		{"png", append([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, 0, 0), FormatPNG, nil},
		{"jpeg", []byte{0xff, 0xd8, 0xff, 0xe0, 0, 0}, FormatJPEG, nil},
		{"gif87a", []byte("GIF87a....."), FormatGIF, nil},
		{"gif89a", []byte("GIF89a....."), FormatGIF, nil},
		{"webp", []byte("RIFF\x24\x00\x00\x00WEBPVP8 "), "", ErrUnsupported},
		{"svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`), "", ErrUnsupported},
		{"html", []byte("<!doctype html><p>oi"), "", ErrUnsupported},
		{"empty", nil, "", ErrUnsupported},
		{"truncated png signature", []byte{0x89, 'P', 'N'}, "", ErrUnsupported},
	}
	for _, tc := range cases {
		got, err := Sniff(tc.data)
		if got != tc.want || !errors.Is(err, tc.err) {
			t.Errorf("%s: got (%q, %v), want (%q, %v)", tc.name, got, err, tc.want, tc.err)
		}
	}
}

func TestProcessCropsScalesAndReencodes(t *testing.T) {
	// 600x300: left third blue, middle third red, right third blue. The
	// centered 300x300 square is exactly the red middle.
	img := solid(600, 300, color.RGBA{0, 0, 255, 255})
	for y := 0; y < 300; y++ {
		for x := 150; x < 450; x++ {
			img.Set(x, y, color.RGBA{255, 0, 0, 255})
		}
	}
	out, err := Process(encodePNG(t, img))
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := jpeg.Decode(bytes.NewReader(out))
	if err != nil {
		t.Fatalf("output is not a JPEG: %v", err)
	}
	if b := decoded.Bounds(); b.Dx() != Size || b.Dy() != Size {
		t.Fatalf("output is %dx%d, want %dx%d", b.Dx(), b.Dy(), Size, Size)
	}
	for _, p := range []image.Point{{5, 5}, {128, 128}, {250, 250}} {
		r, g, b, _ := decoded.At(p.X, p.Y).RGBA()
		if !near(uint8(r>>8), 255, 12) || !near(uint8(g>>8), 0, 12) || !near(uint8(b>>8), 0, 12) {
			t.Fatalf("pixel %v = (%d,%d,%d), want red: the crop is not centered", p, r>>8, g>>8, b>>8)
		}
	}
}

func TestProcessDropsEXIF(t *testing.T) {
	var src bytes.Buffer
	if err := jpeg.Encode(&src, solid(40, 40, color.RGBA{10, 200, 30, 255}), nil); err != nil {
		t.Fatal(err)
	}
	// Insert an APP1/Exif segment with a fake GPS marker right after SOI.
	payload := []byte("Exif\x00\x00GPS-LATITUDE-SECRET")
	segment := append([]byte{0xff, 0xe1, 0, byte(len(payload) + 2)}, payload...)
	raw := src.Bytes()
	withExif := append(append(append([]byte{}, raw[:2]...), segment...), raw[2:]...)
	if !bytes.Contains(withExif, []byte("GPS-LATITUDE-SECRET")) {
		t.Fatal("test setup: EXIF not inserted")
	}

	out, err := Process(withExif)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(out, []byte("Exif")) || bytes.Contains(out, []byte("GPS-LATITUDE-SECRET")) {
		t.Fatal("the stored image still carries the EXIF block")
	}
}

func TestProcessFlattensGIFTransparencyOnWhite(t *testing.T) {
	pal := color.Palette{color.Transparent, color.RGBA{0, 0, 0, 255}}
	frame := image.NewPaletted(image.Rect(0, 0, 10, 10), pal) // all index 0: transparent
	var buf bytes.Buffer
	if err := gif.Encode(&buf, frame, nil); err != nil {
		t.Fatal(err)
	}
	out, err := Process(buf.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	decoded, _ := jpeg.Decode(bytes.NewReader(out))
	r, g, b, _ := decoded.At(100, 100).RGBA()
	if !near(uint8(r>>8), 255, 4) || !near(uint8(g>>8), 255, 4) || !near(uint8(b>>8), 255, 4) {
		t.Fatalf("transparent pixel became (%d,%d,%d), want white", r>>8, g>>8, b>>8)
	}
}

func TestProcessRefusesBadInput(t *testing.T) {
	good := encodePNG(t, solid(8, 8, color.White))
	cases := map[string]struct {
		data []byte
		want error
	}{
		"too wide":      {encodePNG(t, image.NewGray(image.Rect(0, 0, MaxDimension+1, 1))), ErrInvalid},
		"too tall":      {encodePNG(t, image.NewGray(image.Rect(0, 0, 1, MaxDimension+1))), ErrInvalid},
		"truncated png": {good[:len(good)/2], ErrInvalid},
		"only magic":    {[]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, ErrInvalid},
		"webp":          {[]byte("RIFF\x24\x00\x00\x00WEBPVP8 "), ErrUnsupported},
		"svg":           {[]byte("<svg/>"), ErrUnsupported},
		"png disguised": {append([]byte{0xff, 0xd8, 0xff}, good...), ErrInvalid}, // JPEG magic, PNG body
	}
	for name, tc := range cases {
		if _, err := Process(tc.data); !errors.Is(err, tc.want) {
			t.Errorf("%s: err = %v, want %v", name, err, tc.want)
		}
	}
	if _, err := Process(encodePNG(t, image.NewGray(image.Rect(0, 0, MaxDimension, 1)))); err != nil {
		t.Errorf("exactly the limit must pass: %v", err)
	}
}

func TestSquareAveragesAreas(t *testing.T) {
	// 2x2 checkerboard of black and white averages to mid gray in 1x1.
	src := image.NewRGBA(image.Rect(0, 0, 2, 2))
	src.Set(0, 0, color.Black)
	src.Set(1, 1, color.Black)
	src.Set(1, 0, color.White)
	src.Set(0, 1, color.White)
	got := Square(src, 1).RGBAAt(0, 0)
	if !near(got.R, 127, 1) || got.R != got.G || got.G != got.B || got.A != 255 {
		t.Fatalf("average = %+v, want mid gray", got)
	}
}

func TestSquareEnlargesWithNearestPixel(t *testing.T) {
	got := Square(solid(1, 1, color.RGBA{1, 2, 3, 255}), 4)
	for y := 0; y < 4; y++ {
		for x := 0; x < 4; x++ {
			if c := got.RGBAAt(x, y); c != (color.RGBA{1, 2, 3, 255}) {
				t.Fatalf("pixel (%d,%d) = %+v", x, y, c)
			}
		}
	}
}

func TestSquareHonorsNonZeroBounds(t *testing.T) {
	// A sub-image keeps its original coordinates; the crop must use them.
	full := solid(20, 10, color.RGBA{0, 0, 255, 255})
	for x := 10; x < 20; x++ {
		for y := 0; y < 10; y++ {
			full.Set(x, y, color.RGBA{0, 255, 0, 255})
		}
	}
	sub := full.SubImage(image.Rect(10, 0, 20, 10))
	if c := Square(sub, 2).RGBAAt(1, 1); c != (color.RGBA{0, 255, 0, 255}) {
		t.Fatalf("got %+v, want green from the sub-image", c)
	}
}

func TestSquareSemiTransparentOverWhite(t *testing.T) {
	// 50% black (premultiplied 0,0,0,128) over white is mid gray.
	src := image.NewRGBA(image.Rect(0, 0, 1, 1))
	src.SetRGBA(0, 0, color.RGBA{0, 0, 0, 128})
	got := Square(src, 1).RGBAAt(0, 0)
	if !near(got.R, 127, 1) || got.A != 255 {
		t.Fatalf("got %+v, want gray 127 opaque", got)
	}
}

func TestVersionURLAndETag(t *testing.T) {
	v := Version([]byte("abc"))
	if len(v) != 64 || v != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" {
		t.Fatalf("version = %s", v)
	}
	if got := URL("u-1", v); got != "/api/users/u-1/avatar?v=ba7816bf8f01cfea" {
		t.Fatalf("url = %s", got)
	}
	if got := ETag(v); got != `"ba7816bf8f01cfea"` {
		t.Fatalf("etag = %s", got)
	}
}

func TestValidGooglePicture(t *testing.T) {
	for raw, want := range map[string]bool{
		"https://lh3.googleusercontent.com/a/abc=s96-c":                  true,
		"https://googleusercontent.com/x":                                true,
		"http://lh3.googleusercontent.com/a/abc":                         false,
		"https://evil.com/lh3.googleusercontent.com":                     false,
		"https://googleusercontent.com.evil.com/a":                       false,
		"https://user:pw@lh3.googleusercontent.com/a":                    false,
		"https://lh3.googleusercontent.com:8443/a":                       false,
		"javascript:alert(1)":                                            false,
		"data:image/png;base64,AAAA":                                     false,
		"":                                                               false,
		"https://lh3.googleusercontent.com/" + strings.Repeat("a", 2100): false,
	} {
		if got := ValidGooglePicture(raw); got != want {
			t.Errorf("ValidGooglePicture(%.60q) = %t, want %t", raw, got, want)
		}
	}
}

func TestAfterGoogleLogin(t *testing.T) {
	pic := "https://lh3.googleusercontent.com/a/x"
	uploaded := "/api/users/u/avatar?v=1"
	if got := AfterGoogleLogin(&uploaded, true, pic); got == nil || *got != uploaded {
		t.Fatalf("an uploaded photo must win, got %v", got)
	}
	if got := AfterGoogleLogin(nil, false, pic); got == nil || *got != pic {
		t.Fatalf("no upload: want the Google photo, got %v", got)
	}
	old := "https://lh3.googleusercontent.com/a/old"
	if got := AfterGoogleLogin(&old, false, "http://insecure.example/x"); got == nil || *got != old {
		t.Fatalf("invalid picture must keep the current value, got %v", got)
	}
	if got := AfterGoogleLogin(nil, false, ""); got != nil {
		t.Fatalf("no picture: want nil, got %v", *got)
	}
}
