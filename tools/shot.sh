export MSYS_NO_PATHCONV=1
A=/f/Android/sdk/platform-tools/adb.exe
$A shell screencap -p /sdcard/sendmaster_shot.png 2>/dev/null
cd "$TMP/sendmaster" && $A pull /sdcard/sendmaster_shot.png raw.png >/dev/null 2>&1
ffmpeg -v error -y -i raw.png -vf scale=430:-1 "$1.png" && echo "$TMP/sendmaster/$1.png"
