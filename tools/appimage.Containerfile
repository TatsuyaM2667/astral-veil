# glibc build env for Tauri AppImage (host is musl/Chimera, where linuxdeploy cannot work)
FROM docker.io/library/ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl wget file build-essential pkg-config patchelf xz-utils \
      libwebkit2gtk-4.1-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev \
    && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal
RUN curl -fsSL https://nodejs.org/dist/v22.12.0/node-v22.12.0-linux-x64.tar.xz | tar -xJ -C /opt \
    && ln -s /opt/node-v22.12.0-linux-x64/bin/* /usr/local/bin/
RUN npm i -g @tauri-apps/cli@2
ENV PATH=/root/.cargo/bin:$PATH
WORKDIR /work
