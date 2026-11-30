#!/bin/bash

set -u

file="$1"
title="${2:-$(basename "$file")}"

if [ ! -f "$file" ]; then
  printf '\033[31mNo image at %s\033[0m\n\nPress any key to close.' "$file"
  read -rsn1

  exit 1
fi

draw() {
  local cols lines

  cols=$(tput cols)
  lines=$(tput lines)

  # A screen clear does not remove Kitty images. Delete them first.
  printf '\033_Ga=d,d=A\033\\\033[2J\033[H'

  # Without `--animate off`, `chafa` plays a GIF without end, and the viewer
  # cannot read the keys.
  chafa -f kitty --animate off --scale max --align mid,mid --size "${cols}x$((lines - 1))" "$file"

  printf '\033[%d;1H\033[2m%s · q close\033[0m' "$lines" "$(printf '%s' "$title" | tr -d '\000-\037\177')"
}

trap draw WINCH

draw

while true; do
  IFS= read -rsn1 key
  read_status=$?

  # A `WINCH` stops `read` with a status above 128. Any other failure is EOF.
  if [ "$read_status" -gt 128 ]; then continue; fi

  if [ "$read_status" -ne 0 ]; then break; fi

  case "$key" in
    q | Q | $'\e' | '') break ;;
  esac
done
