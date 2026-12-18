alias cc='claude --dangerously-skip-permissions --settings "$DOTDIR/config/claude/settings.base.json"'
alias cx="codex --dangerously-bypass-approvals-and-sandbox"

alias cd="z"

alias ls='EZA_CONFIG_DIR=$XDG_CONFIG_HOME/eza eza'

alias pwb="git rev-parse --abbrev-ref HEAD"

alias sg="ast-grep"

[[ -n $KITTY_WINDOW_ID ]] && alias ssh="kitten ssh"

alias sync="brew update && brew upgrade && brew cleanup && ya pkg upgrade"

alias vi="nvim"
alias vim="nvim"
