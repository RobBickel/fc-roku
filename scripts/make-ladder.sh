#!/bin/sh
# Deterministic 60 s ABR ladder for on-device stream tests (generated, not committed): four H.264 rungs,
# 4 s CMAF segments with aligned keyframes, one set of segments behind both a DASH MPD and an HLS playlist.
set -e
out="build/streams/ladder"
[ -f "$out/manifest.mpd" ] && [ -f "$out/master.m3u8" ] && exit 0
mkdir -p "$out"
ffmpeg -loglevel error -y \
  -f lavfi -i testsrc2=size=1920x1080:rate=30 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 60 \
  -filter_complex "[0:v]split=4[a][b][c][d];[a]scale=640:360[v0];[b]scale=960:540[v1];[c]scale=1280:720[v2];[d]null[v3]" \
  -map "[v0]" -map "[v1]" -map "[v2]" -map "[v3]" -map 1:a \
  -c:v libx264 -preset veryfast -profile:v high -pix_fmt yuv420p -g 120 -keyint_min 120 -sc_threshold 0 \
  -b:v:0 600k  -maxrate:v:0 660k  -bufsize:v:0 1200k \
  -b:v:1 1500k -maxrate:v:1 1650k -bufsize:v:1 3000k \
  -b:v:2 3000k -maxrate:v:2 3300k -bufsize:v:2 6000k \
  -b:v:3 6000k -maxrate:v:3 6600k -bufsize:v:3 12000k \
  -c:a aac -b:a 128k \
  -f dash -seg_duration 4 -use_template 1 -use_timeline 0 -hls_playlist 1 \
  -init_seg_name 'init-$RepresentationID$.m4s' -media_seg_name 'seg-$RepresentationID$-$Number%05d$.m4s' \
  -adaptation_sets "id=0,streams=v id=1,streams=a" "$out/manifest.mpd"
echo "made $out"
