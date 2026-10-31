# The Linux tools that make a Windows installer: NSIS, unzip, and what turns the SVG icon into an .ico.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends nsis unzip imagemagick librsvg2-bin ca-certificates && rm -rf /var/lib/apt/lists/*
