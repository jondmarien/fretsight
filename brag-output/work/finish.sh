#!/usr/bin/env bash
# finish.sh PICTURE.mkv SOUND.wav : writes brag.mp4, its poster and the preview in the README.
# Frame 294 is the poster, and it stands in for frame 0, so that every site shows it as the thumbnail.
set -euo pipefail
out=$(cd "$(dirname "$0")/.." && pwd)
colour="scale=in_color_matrix=bt601:in_range=tv:flags=accurate_rnd+full_chroma_int,format=gbrp"
colour+=",scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd,format=yuv420p,setsar=1"
ffmpeg -v error -y -i "$1" -i "$2" -filter_complex "[0]split[p][a];\
[p]trim=start_frame=294:end_frame=295,setpts=PTS-STARTPTS[p1];[a]trim=start_frame=1,setpts=PTS-STARTPTS[a1];\
[p1][a1]concat=n=2,$colour[v]" -map "[v]" -map 1:a -r 60 -c:v libx264 -preset medium -crf 20.5 -profile:v high \
  -colorspace bt709 -color_primaries bt709 -color_trc iec61966-2-1 -color_range tv \
  -c:a aac -b:a 192k -movflags +faststart "$out/brag.mp4"
ffmpeg -v error -y -i "$out/brag.mp4" -frames:v 1 -q:v 2 "$out/brag.jpg"
ffmpeg -v error -y -i "$out/brag.mp4" -an -vf "fps=12,scale=880:-2:flags=lanczos,format=yuv420p" \
  -c:v libwebp_anim -quality 55 -compression_level 4 -loop 0 "$out/../docs/readme/demo.webp"
