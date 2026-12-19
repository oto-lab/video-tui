# video-tui

Play video as monochrome text in your terminal with Node.js. Put `ffmpeg` and `ffplay` on your `PATH`.

## Play

```sh
node video-tui.mjs "path/to/video.mp4"
node video-tui.mjs "path/to/video.mp4" -t white -m sextant -v off
```

| Startup option | Key | Values |
| --- | --- | --- |
| `-t`, `--transparent` | `t` | `none` (default), `white`, `black` |
| `-m`, `--mode` | `m` | `block` (default), `braille`, `sextant` |
| `-v`, `--volume` | `v` | `on` (default), `off` |
| | `q` | Quit |

The sextant mode draws solid blocks in a 2×3 grid per character. Use a font with block sextant glyphs, such as [Cascadia Code](https://github.com/microsoft/cascadia-code/blob/main/FONTLOG.txt).

## Demo

Download Bad Apple!! with `yt-dlp`, then launch without a video path to play `assets/demo.webm`.

```sh
yt-dlp -f "bv[ext=webm]+ba[ext=webm]/b[ext=webm]" --merge-output-format webm -o "assets/demo.%(ext)s" "https://www.youtube.com/watch?v=FtutLA63Cp8"
node video-tui.mjs
```
