# Partner-shop posters

Print-ready posters for laundries that partner with laundriroom. Hang one at
the counter; the QR takes customers to the sign-up / order flow.

| File | Size | Dimensions |
| --- | --- | --- |
| `laundriroom-poster-A3.pdf` | A3 | 297 × 420 mm |
| `laundriroom-poster-A2.pdf` | A2 | 420 × 594 mm |

Both are the same Ink & Ivory artwork; A2 is the A3 scaled up (ISO A sizes
share the √2 aspect ratio, so it fills the page edge-to-edge with no crop).

## What's on them

- The white logo and the top-right pill each sit on a **soft-edged dark chip**
  so they pop and stay legible over the photo (no band across the top).
- **"PARTNERED WITH ____"** pill, top-right — a **blank white write-in box**.
  Hand-write (or stamp) the partner shop's name on the printed poster.
- **"Scan to enter"** QR, bottom-left.
- **"UP TO 20% DISCOUNT"** seal, bottom-right, above the wordmark.
- `www.laundriroom.ng` · *Terms apply*.

## Editing

These were produced by rasterising the source PDF at 300 dpi, editing the
raster (Pillow), and re-exporting at exact A3 / A2 page sizes (reportlab).
Keep this folder as the source of truth so the posters survive fresh
checkouts.
