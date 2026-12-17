#!/bin/sh
# Stand-in for /usr/bin/AppImageLauncher inside the release builder container.
# The host's binfmt_misc entry sends every AppImage exec here as: <shim> <appimage> [args].
# Clear the AppImage magic (bytes 8-10, unused ELF e_ident padding) so the kernel
# runs the file as a plain ELF, then exec it. Patching once is enough: the next
# exec no longer matches binfmt. A read-only file is copied first.
set -e
src=$1
shift
if [ ! -w "$src" ]; then
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/appimage.XXXXXX")
  cp "$src" "$tmp/$(basename "$src")"
  src="$tmp/$(basename "$src")"
fi
printf '\000\000\000' | dd of="$src" bs=1 seek=8 conv=notrunc status=none
chmod +x "$src"
exec "$src" "$@"
