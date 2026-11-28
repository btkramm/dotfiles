# shellcheck shell=bash

# The zsh modules are not POSIX or Bash scripts, and shellcheck and shfmt do not
# support zsh. macOS has Bash 3.2, which has no `mapfile`.
files=()

while IFS= read -r file; do
  if [[ $(head -n 1 "$file") =~ ^\#!.*(/|[[:space:]])(ba)?sh$ ]]; then
    files+=("$file")
  fi
done < <(git ls-files --cached --others --exclude-standard | grep -v '^config/zsh/')

# shfmt removes the column alignment of the `yabai -m config` options.
shfmt_files=()

for file in "${files[@]}"; do
  if [[ $file != config/yabai/yabairc ]]; then
    shfmt_files+=("$file")
  fi
done
