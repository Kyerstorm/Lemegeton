import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const wgslLoader = fileURLToPath(
  new URL("./src/Components/Three/wgsl-loader.cjs", import.meta.url),
);

const nextConfig: NextConfig = {
  output: "export",
  productionBrowserSourceMaps: false,
  enablePrerenderSourceMaps: false,
  trailingSlash: false,
  images: { unoptimized: true },
  reactStrictMode: true,
  turbopack: {
    rules: {
      "*.wgsl": {
        loaders: [{ loader: wgslLoader }],
        as: "*.js",
      },
    },
  },
};

export default nextConfig;
