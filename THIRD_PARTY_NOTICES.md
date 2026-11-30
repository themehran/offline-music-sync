# Third-Party Notices

This application bundles third-party software and binaries. Each component is licensed
by its upstream authors under the terms listed below; the full license texts are also
packaged inside the app under `resources/licenses/` and included in the repository.

| Component | License | Source |
| --- | --- | --- |
| Electron / Chromium | MIT / BSD-style | https://www.electronjs.org/ — packaged by electron-builder; the Electron license and Chromium notices are included in the app |
| ffmpeg / ffprobe | GPLv3 | https://ffmpeg.org/ — bundled via the `ffmpeg-static` and `ffprobe-static` npm packages (`resources/licenses/ffmpeg.txt`, `ffmpeg-binary.txt`, `ffprobe.txt`) |
| yt-dlp | Unlicense | https://github.com/yt-dlp/yt-dlp (`resources/licenses/yt-dlp.txt`) |
| Deno | MIT | https://github.com/denoland/deno (`resources/licenses/deno.txt`) |
| uv | MIT or Apache-2.0 | https://github.com/astral-sh/uv (`resources/licenses/uv-MIT.txt`, `resources/licenses/uv-APACHE.txt`) |
| Vazirmatn font | SIL Open Font License 1.1 | https://github.com/rastikerdar/vazirmatn (`resources/licenses/Vazirmatn-OFL.txt`) |

The project's own MIT license (see `LICENSE`) covers this repository's source code only.
It does not cover the bundled ffmpeg/ffprobe binaries, which are GPLv3 works owned by the
FFmpeg project. Optional Python tools (`spotdl`, `gamdl`) are installed by the user into
the app data folder at runtime and are never redistributed with the app.
