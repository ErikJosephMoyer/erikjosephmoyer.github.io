#!/bin/bash
# Convert images to lossless WebP next to the originals. Needs: brew install webp
# usage: resources/tools/to-webp.sh photo.png other.jpg
for f in "$@"; do cwebp -lossless "$f" -o "${f%.*}.webp" && echo "wrote ${f%.*}.webp"; done
