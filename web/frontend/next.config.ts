import { fileURLToPath } from "node:url";
import { BlaWebpackPlugin } from "bla-agents/bundler";
import type { NextConfig } from "next";

const wgslLoader = fileURLToPath(
  new URL("./src/components/three/wgsl-loader.cjs", import.meta.url),
);

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_BASE_URL: process.env.NEXT_PUBLIC_BASE_URL ?? process.env.DASHBOARD_PUBLIC_URL ?? "",
  },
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
  webpack(config, { dev, isServer }) {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
    };
    config.module.rules.push({
      test: /\.wgsl$/,
      type: "javascript/auto",
      use: [{ loader: wgslLoader }],
    });

    if (!dev && !isServer) {
      config.plugins.push(
        new BlaWebpackPlugin({
          intensity: "bankrupt",
          seed: "lemegeton-v3-dashboard",
          honeySourceMap: true,
          failBuildOnError: true,
        }),
      );
    }

    return config;
  },
};

export default nextConfig;
