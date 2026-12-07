#!/bin/sh
# The app's icons and launch pictures for both platforms, from the desktop app's icon (desktop/icons/icon.png): run
# once after that picture changes, and commit what it writes. Needs ImageMagick (magick).
set -e
cd "$(dirname "$0")/.."
SRC=../desktop/icons/icon.png
BG='#c9d3dc'   # the loading screen's sky (web/index.html)
RES=android/app/src/main/res
for d in mdpi:48:108 hdpi:72:162 xhdpi:96:216 xxhdpi:144:324 xxxhdpi:192:432; do
    name=${d%%:*}; rest=${d#*:}; size=${rest%%:*}; fg=${rest#*:}
    magick "$SRC" -filter point -resize "${size}x${size}" "$RES/mipmap-$name/ic_launcher.png"
    magick "$SRC" -filter point -resize "${size}x${size}" \( +clone -alpha extract -fill black -colorize 100 -fill white -draw "circle $((size / 2)),$((size / 2)) $((size / 2)),0" \) -alpha off -compose CopyOpacity -composite "$RES/mipmap-$name/ic_launcher_round.png"
    # the adaptive icon's foreground: the picture in the middle two thirds, the launcher's mask round it
    inner=$((fg * 62 / 100))
    magick -size "${fg}x${fg}" xc:none \( "$SRC" -filter point -resize "${inner}x${inner}" \) -gravity center -composite "$RES/mipmap-$name/ic_launcher_foreground.png"
done
printf '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">%s</color>\n</resources>\n' "$BG" > "$RES/values/ic_launcher_background.xml"
# launch pictures: the icon on the sky colour, whatever the screen's shape
for f in "$RES"/drawable*/splash.png; do
    geo=$(magick identify -format '%wx%h' "$f"); w=${geo%x*}; h=${geo#*x}
    s=$(( (w < h ? w : h) * 28 / 100 ))
    magick -size "$geo" "xc:$BG" \( "$SRC" -filter point -resize "${s}x${s}" \) -gravity center -composite "$f"
done
IOS=ios/App/App/Assets.xcassets
magick "$SRC" -filter point -resize 1024x1024 -background "$BG" -alpha remove -alpha off "$IOS/AppIcon.appiconset/AppIcon-512@2x.png"
for f in "$IOS"/Splash.imageset/*.png; do
    magick -size 2732x2732 "xc:$BG" \( "$SRC" -filter point -resize 600x600 \) -gravity center -composite "$f"
done
echo "icons written"
