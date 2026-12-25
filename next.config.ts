import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pg 是原生依赖，交给 Node 运行时直接 require，不参与打包
  serverExternalPackages: ["pg"],
};

export default nextConfig;
