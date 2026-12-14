"""Regenerate the checked-in Windows artwork from the transparent Hodges logo."""

from pathlib import Path

from PIL import Image, ImageOps

DESKTOP = Path(__file__).resolve().parents[1]
RESOURCES = DESKTOP / "resources"


def render(logo, size, coverage):
  canvas = Image.new("RGBA", size)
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

  render(logo, (492, 942), 0.72).save(RESOURCES / "wizard-welcome.png")
  render(logo, (192, 192), 0.80).save(RESOURCES / "wizard-header.png")

  frames = [render(logo, (size, size), 0.9) for size in (16, 24, 32, 44, 48, 64, 128, 256)]
  frames[-1].save(
    RESOURCES / "icon.ico",
    sizes=[frame.size for frame in frames],
    append_images=frames[:-1],
  )


if __name__ == "__main__":
  main()
