#!/bin/zsh -l

cd -- "${0:A:h}" || exit 1

if ! command -v node >/dev/null; then
    nvm_script="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
    if [[ -s "$nvm_script" ]]; then
        source "$nvm_script" --no-use
        nvm use default --silent
    fi
fi

if ! command -v node >/dev/null; then
    print -u2 "Node.js is required. Install Node.js, then open this launcher again."
    exit 1
fi

exec node index.js --apply
