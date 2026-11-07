# The Linux tools that make a Windows installer: NSIS, unzip, cabextract (the window's engine comes as a .cab), and what turns the
# SVG icon into an .ico.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends nsis unzip cabextract imagemagick librsvg2-bin ca-certificates && rm -rf /var/lib/apt/lists/*
