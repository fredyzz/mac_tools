#!/usr/bin/env bash
# Enlaza envclean y envpush en ~/.local/bin con symlinks a este repo.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="$HOME/.local/bin"

mkdir -p "$BIN_DIR"

for tool in envclean envpush; do
  src="$REPO_DIR/$tool.mjs"
  dest="$BIN_DIR/$tool"

  if [ ! -f "$src" ]; then
    echo "Error: falta $src" >&2
    exit 1
  fi
  chmod +x "$src"

  # Si ya hay un archivo normal distinto al del repo, se guarda una copia antes de reemplazarlo.
  if [ -e "$dest" ] && [ ! -L "$dest" ] && ! cmp -s "$src" "$dest"; then
    backup="$dest.bak.$(date +%Y%m%d%H%M%S)"
    mv "$dest" "$backup"
    echo "Aviso: ya existía $dest y era distinto; copia guardada en $backup"
  fi

  ln -sfn "$src" "$dest"
  echo "✓ $dest → $src"
done

if ! command -v node >/dev/null 2>&1; then
  echo "Aviso: no encuentro \"node\" en el PATH; las herramientas lo necesitan."
fi

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo
    echo "Aviso: $BIN_DIR no está en tu PATH."
    echo "Agrega esta línea a tu ~/.zshrc y abre una terminal nueva:"
    echo "  export PATH=\"\$HOME/.local/bin:\$PATH\""
    ;;
esac
