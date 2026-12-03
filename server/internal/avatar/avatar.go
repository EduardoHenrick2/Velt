// server/internal/avatar/avatar.go
//
// Package avatar turns an uploaded profile photo into the stored version and
// checks Google photo URLs. Standard library only: PNG, JPEG and GIF in, a
// 256x256 JPEG out. Contract: docs/protocol.md ("Avatar").
package avatar

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"net/url"
	"strings"
)

const (
	// MaxUploadBytes is the largest accepted file (5 MB).
	MaxUploadBytes = 5 << 20
	// MaxDimension bounds width and height, read from the header before
	// decoding, so a small file cannot expand into a huge bitmap.
	MaxDimension = 2048
	// Size is the side of the stored square image.
	Size = 256
	// ContentType of the stored image.
	ContentType = "image/jpeg"
	// jpegQuality of the stored image.
	jpegQuality = 85
	// maxGoogleURLLength bounds a stored Google photo URL.
	maxGoogleURLLength = 2048
)

// Errors of Process.
var (
	// ErrUnsupported: not PNG, JPEG or GIF (by the file's first bytes).
	ErrUnsupported = errors.New("unsupported image format")
	// ErrInvalid: corrupt, truncated, empty or larger than MaxDimension.
	ErrInvalid = errors.New("invalid image")
)

// Formats recognized by Sniff (the names image.DecodeConfig reports).
const (
	FormatPNG  = "png"
	FormatJPEG = "jpeg"
	FormatGIF  = "gif"
)

var (
	pngMagic  = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	jpegMagic = []byte{0xff, 0xd8, 0xff}
	gif87a    = []byte("GIF87a")
	gif89a    = []byte("GIF89a")
)

// Sniff tells the format from the file's first bytes (its signature), never
// from a name or a declared Content-Type. WebP, SVG and everything else are
// ErrUnsupported.
func Sniff(data []byte) (string, error) {
	switch {
	case bytes.HasPrefix(data, pngMagic):
		return FormatPNG, nil
	case bytes.HasPrefix(data, jpegMagic):
		return FormatJPEG, nil
	case bytes.HasPrefix(data, gif87a), bytes.HasPrefix(data, gif89a):
		return FormatGIF, nil
	}
	return "", ErrUnsupported
}

// decodeConfig and decode use the format's own decoder, so the bytes are
// read as the format Sniff found and nothing else.
func decodeConfig(format string, data []byte) (image.Config, error) {
	r := bytes.NewReader(data)
	switch format {
	case FormatPNG:
		return png.DecodeConfig(r)
	case FormatJPEG:
		return jpeg.DecodeConfig(r)
	default:
		return gif.DecodeConfig(r)
	}
}

func decode(format string, data []byte) (image.Image, error) {
	r := bytes.NewReader(data)
	switch format {
	case FormatPNG:
		return png.Decode(r)
	case FormatJPEG:
		return jpeg.Decode(r)
	default:
		return gif.Decode(r) // first frame
	}
}

// Process validates an upload and returns the image to store: center-cropped
// to a square, scaled to Size x Size, transparency flattened on white, and
// re-encoded as JPEG. Re-encoding drops every metadata block (EXIF, GPS).
func Process(data []byte) ([]byte, error) {
	format, err := Sniff(data)
	if err != nil {
		return nil, err
	}
	cfg, err := decodeConfig(format, data)
	if err != nil {
		return nil, ErrInvalid
	}
	if cfg.Width < 1 || cfg.Height < 1 || cfg.Width > MaxDimension || cfg.Height > MaxDimension {
		return nil, ErrInvalid
	}
	img, err := decode(format, data)
	if err != nil {
		return nil, ErrInvalid
	}
	// The decoded image must agree with the header: a GIF frame can be larger
	// than the logical screen DecodeConfig reported.
	if b := img.Bounds(); b.Dx() < 1 || b.Dy() < 1 || b.Dx() > MaxDimension || b.Dy() > MaxDimension {
		return nil, ErrInvalid
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, Square(img, Size), &jpeg.Options{Quality: jpegQuality}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// Square crops the centered square of src and scales it to size x size by
// area averaging (box filter): each output pixel is the mean of the source
// pixels it covers. When enlarging, each output pixel takes the nearest source
// pixel. Colors are composited over white, so the result is fully opaque.
func Square(src image.Image, size int) *image.RGBA {
	b := src.Bounds()
	side := b.Dx()
	if b.Dy() < side {
		side = b.Dy()
	}
	x0 := b.Min.X + (b.Dx()-side)/2
	y0 := b.Min.Y + (b.Dy()-side)/2

	dst := image.NewRGBA(image.Rect(0, 0, size, size))
	for dy := 0; dy < size; dy++ {
		sy0, sy1 := span(dy, side, size)
		for dx := 0; dx < size; dx++ {
			sx0, sx1 := span(dx, side, size)
			var r, g, bl, a, n uint64
			for sy := y0 + sy0; sy < y0+sy1; sy++ {
				for sx := x0 + sx0; sx < x0+sx1; sx++ {
					cr, cg, cb, ca := src.At(sx, sy).RGBA() // premultiplied, 16 bits
					r, g, bl, a = r+uint64(cr), g+uint64(cg), bl+uint64(cb), a+uint64(ca)
					n++
				}
			}
			r, g, bl, a = r/n, g/n, bl/n, a/n
			// Over white (premultiplied): out = c + white*(1-alpha).
			white := 0xffff - a
			dst.SetRGBA(dx, dy, color.RGBA{
				R: uint8((r + white) >> 8),
				G: uint8((g + white) >> 8),
				B: uint8((bl + white) >> 8),
				A: 0xff,
			})
		}
	}
	return dst
}

// span is the half-open range of source offsets (within a side-long square)
// covered by output pixel i of size. It is never empty.
func span(i, side, size int) (int, int) {
	start := i * side / size
	end := (i + 1) * side / size
	if end <= start {
		end = start + 1
	}
	return start, end
}

// Version is the hex SHA-256 of the stored image: its ETag and URL version.
func Version(stored []byte) string {
	sum := sha256.Sum256(stored)
	return hex.EncodeToString(sum[:])
}

// URL is the avatarUrl of an uploaded photo: a path on this server, resolved
// by the client against the API origin. The version changes with each photo.
func URL(userID, version string) string {
	if len(version) > 16 {
		version = version[:16]
	}
	return "/api/users/" + userID + "/avatar?v=" + version
}

// ETag of a stored image of the given version (quoted, per RFC 9110).
func ETag(version string) string {
	if len(version) > 16 {
		version = version[:16]
	}
	return `"` + version + `"`
}

// ValidGooglePicture accepts only https URLs on googleusercontent.com (or a
// subdomain), without credentials and at most 2048 characters.
func ValidGooglePicture(raw string) bool {
	if raw == "" || len(raw) > maxGoogleURLLength {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "googleusercontent.com" || strings.HasSuffix(host, ".googleusercontent.com")
}

// AfterGoogleLogin decides the avatarUrl of an account that just signed in
// with Google: an uploaded photo always wins; otherwise the (valid) Google
// photo; otherwise whatever was there.
func AfterGoogleLogin(current *string, hasUpload bool, picture string) *string {
	if hasUpload || !ValidGooglePicture(picture) {
		return current
	}
	p := picture
	return &p
}
