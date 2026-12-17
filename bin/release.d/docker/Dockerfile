# Builder for the hexi-side desktop release stages (bin/release.d/desktop-linux.sh,
# bin/release.d/desktop-windows.sh). Built and run by bin/release.d/in-docker.sh.
#
# Ubuntu 24.04 = the GitHub ubuntu-latest image the CI Linux build used, so the
# AppImage/deb link against the same glibc/webkit as before.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential ca-certificates curl wget file git pkg-config rsync xz-utils \
      libssl-dev libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev libxdo-dev patchelf \
      squashfs-tools desktop-file-utils xdg-utils \
      nsis lld llvm clang \
  && rm -rf /var/lib/apt/lists/*

# Node 20 (CI uses actions/setup-node 20).
COPY --from=node:20-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=node:20-bookworm-slim /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && node --version && npm --version

# Rust stable + the Windows MSVC target + cargo-xwin (Windows cross build).
# Toolchain in /opt (read-only use); CARGO_HOME for registries is set per run.
ENV RUSTUP_HOME=/opt/rustup PATH=/opt/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | CARGO_HOME=/opt/cargo sh -s -- -y --profile minimal --default-toolchain stable \
 && CARGO_HOME=/opt/cargo rustup target add x86_64-pc-windows-msvc \
 && CARGO_HOME=/opt/cargo cargo install --locked cargo-xwin \
 && rm -rf /opt/cargo/registry /opt/cargo/git \
 && chmod -R a+rwX /opt/rustup /opt/cargo

# The host (hexi) has AppImageLauncher registered in binfmt_misc for the AppImage
# magic, without the F flag: the kernel looks /usr/bin/AppImageLauncher up INSIDE
# this container. This shim stands in for it so Tauri's linuxdeploy AppImages run.
COPY appimage-shim.sh /usr/bin/AppImageLauncher
RUN chmod 755 /usr/bin/AppImageLauncher
ENV APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=true
