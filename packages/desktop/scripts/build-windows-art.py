"""Regenerate the checked-in Windows artwork from the transparent Hodges logo."""

from pathlib import Path

from PIL import Image, ImageOps

DESKTOP = Path(__file__).resolve().parents[1]
RESOURCES = DESKTOP / "resources"
APPX = RESOURCES / "appx"
PLATE = "#f3f3f3"  # Matches appx.backgroundColor in dist.ts.


def render(logo, size, coverage, background=None):
  canvas = Image.new("RGBA", size, background or (0, 0, 0, 0))
  if background:
    # Matte before resizing so antialiased edges blend into the tile.
    matte = Image.new("RGBA", logo.size, background)
    matte.alpha_composite(logo)
    logo = matte
  bound = round(min(size) * coverage)
  mark = ImageOps.contain(logo, (bound, bound), Image.Resampling.LANCZOS)
  origin = (size[0] - mark.width) // 2, (size[1] - mark.height) // 2
  canvas.alpha_composite(mark, origin)
  return canvas


def main():
  with Image.open(DESKTOP.parents[1] / "images" / "logo-1000.png") as source:
    logo = source.convert("RGBA")
  bounds = logo.getchannel("A").getbbox()
  if bounds is None:
    raise ValueError("The Hodges logo is fully transparent")
  logo = logo.crop(bounds)
  APPX.mkdir(parents=True, exist_ok=True)

  render(logo, (492, 942), 0.72).save(RESOURCES / "wizard-welcome.png")
  render(logo, (192, 192), 0.80).save(RESOURCES / "wizard-header.png")

  for name, width, height, coverage in [
    ("StoreLogo", 256, 256, 0.72),
    ("Square44x44Logo", 44, 44, 0.72),
    ("Square150x150Logo", 150, 150, 0.62),
    ("Wide310x150Logo", 310, 150, 0.62),
  ]:
    for scale in (100, 125, 150, 200, 400):
      size = round(width * scale / 100), round(height * scale / 100)
      tile = render(logo, size, coverage, PLATE).convert("RGB")
      tile.save(APPX / f"{name}.scale-{scale}.png")
      if scale == 400:
        # The installer can read the unqualified logo directly.
        tile.save(APPX / f"{name}.png")

  frames = []
  for size in (16, 24, 32, 44, 48, 64, 128, 256):
    frame = render(logo, (size, size), 0.9)
    frames.append(frame)
    if size in (16, 24, 32, 44, 48, 256):
      # Without these variants the shell can add its own accent-colour square.
      for suffix in ("", "_altform-unplated", "_altform-lightunplated"):
        frame.save(APPX / f"Square44x44Logo.targetsize-{size}{suffix}.png")
  frames[-1].save(
    RESOURCES / "icon.ico",
    sizes=[frame.size for frame in frames],
    append_images=frames[:-1],
  )


if __name__ == "__main__":
  main()
